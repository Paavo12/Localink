const multer = require('multer');

// Use memory storage (no disk writing)
const storage = multer.memoryStorage();

function rejection(message) {
  const err = new Error(message);
  err.isUploadRejection = true; // lets server.js return a 400 with this message
  return err;
}

const fileFilter = (req, file, cb) => {
  // Accept any raster image type (checked via MIME type), including newer
  // formats like AVIF, HEIC (iPhone default) and GIF. SVG is excluded: it
  // is an XML document that can carry script, so it isn't safe to accept
  // as a user-supplied "photo".
  if (file.mimetype && file.mimetype.startsWith('image/') && file.mimetype !== 'image/svg+xml') {
    return cb(null, true);
  }
  cb(rejection('Only image files are allowed (JPG, PNG, WebP, HEIC, GIF, AVIF).'));
};

const upload = multer({ storage, fileFilter, limits: { fileSize: 5 * 1024 * 1024 } });

// Proof-of-payment uploads can be a photo, scan, or PDF of a bank
// receipt/statement. Previously this accepted literally any file type
// (HTML, executables, ...), which then got stored on Cloudinary.
const documentFileFilter = (req, file, cb) => {
  const ok = file.mimetype === 'application/pdf'
    || (file.mimetype && file.mimetype.startsWith('image/') && file.mimetype !== 'image/svg+xml');
  if (ok) return cb(null, true);
  cb(rejection('Proof of payment must be an image or a PDF.'));
};
const uploadAny = multer({ storage, fileFilter: documentFileFilter, limits: { fileSize: 10 * 1024 * 1024 } });

module.exports = upload;
module.exports.uploadAny = uploadAny;
