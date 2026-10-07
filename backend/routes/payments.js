const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { authenticateToken, requireRole } = require('../middleware/auth');
const pool = require('../db/pool');
const { uploadAny } = require('../middleware/upload');
const { uploadBuffer } = require('../utils/cloudinary');
const { isUUID } = require('../utils/validate');

// ---------- Helper: Generate invoice number ----------
// 6 random hex chars (16.7M per month) instead of 4 random digits (10k per
// month, which collides on invoice_number's UNIQUE constraint surprisingly
// early). The insert below also retries on the rare collision.
function generateInvoiceNumber() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const random = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `INV-${year}${month}-${random}`;
}

// Shown to providers on the checkout page. Override per environment
// without a code change.
const BANKING_DETAILS = {
  bank: process.env.BANK_NAME || 'Bank Windhoek',
  accountType: process.env.BANK_ACCOUNT_TYPE || 'CHK',
  accountNumber: process.env.BANK_ACCOUNT_NUMBER || '8058902191',
  branchCode: process.env.BANK_BRANCH_CODE || '483-871',
};

// ---------- 1. Request invoice (user) ----------
router.post('/request-invoice', authenticateToken, requireRole('provider'), async (req, res) => {
  const { tier } = req.body;
  const userId = req.user.id;

  const prices = {
    verified: 149.00,
    premium: 399.00,
  };

  if (!prices[tier]) {
    return res.status(400).json({ error: 'Invalid tier selected' });
  }

  try {
    // Check if user already has a pending request for same tier
    const existing = await pool.query(
      `SELECT id FROM payment_requests 
       WHERE user_id = $1 AND tier = $2 AND status IN ('pending', 'submitted')`,
      [userId, tier]
    );
    if (existing.rows.length > 0) {
      return res.status(409).json({ error: 'You already have a pending request for this tier. Please wait for admin approval.' });
    }

    const amount = prices[tier];

    let result;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        result = await pool.query(
          `INSERT INTO payment_requests (user_id, invoice_number, tier, amount, status)
           VALUES ($1, $2, $3, $4, 'pending')
           RETURNING id, invoice_number, tier, amount, status, created_at`,
          [userId, generateInvoiceNumber(), tier, amount]
        );
        break;
      } catch (err) {
        if (err.code !== '23505' || attempt === 2) throw err; // retry only invoice-number collisions
      }
    }
    const invoiceNumber = result.rows[0].invoice_number;

    res.status(201).json({
      message: 'Invoice generated successfully',
      invoice: result.rows[0],
      bankingDetails: {
        ...BANKING_DETAILS,
        reference: invoiceNumber,
      },
      instructions: 'Please transfer the exact amount and upload proof of payment below.',
    });
  } catch (error) {
    console.error('Invoice generation error:', error);
    res.status(500).json({ error: 'Failed to generate invoice' });
  }
});

// ---------- 2. Upload proof of payment ----------
router.post(
  '/upload-proof',
  authenticateToken,
  uploadAny.single('proofImage'),
  async (req, res) => {
    const { invoiceId } = req.body;
    if (!invoiceId || !isUUID(invoiceId)) {
      return res.status(400).json({ error: 'Invoice ID is required' });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'Please upload a proof of payment file' });
    }

    try {
      // Verify invoice belongs to user and is pending/submitted
      const invoiceCheck = await pool.query(
        `SELECT id, status FROM payment_requests 
         WHERE id = $1 AND user_id = $2`,
        [invoiceId, req.user.id]
      );
      if (invoiceCheck.rows.length === 0) {
        return res.status(404).json({ error: 'Invoice not found' });
      }
      const invoice = invoiceCheck.rows[0];
      if (invoice.status !== 'pending' && invoice.status !== 'submitted') {
        return res.status(400).json({ error: 'This invoice cannot be updated' });
      }

      // Upload to Cloudinary (folder: 'proofs'). resource_type: 'auto' lets
      // Cloudinary correctly store PDFs/documents as well as images, instead
      // of assuming everything is an image (which would fail for PDFs).
      const uploadResult = await uploadBuffer(req.file.buffer, {
        folder: 'localink/proofs',
        resource_type: 'auto',
      });
      const imageUrl = uploadResult.secure_url;

      // Update invoice with proof and status
      await pool.query(
        `UPDATE payment_requests 
         SET proof_image_url = $1, status = 'submitted', updated_at = NOW() 
         WHERE id = $2`,
        [imageUrl, invoiceId]
      );

      res.json({ message: 'Proof uploaded successfully', imageUrl });
    } catch (error) {
      console.error('Proof upload error:', error);
      res.status(500).json({ error: 'Failed to upload proof' });
    }
  }
);
// ---------- 3. Get user's invoice status ----------
router.get('/my-invoices', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, invoice_number, tier, amount, status, proof_image_url, created_at, updated_at
       FROM payment_requests
       WHERE user_id = $1
       ORDER BY created_at DESC`,
      [req.user.id]
    );
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching invoices:', error);
    res.status(500).json({ error: 'Failed to fetch invoices' });
  }
});

module.exports = router;