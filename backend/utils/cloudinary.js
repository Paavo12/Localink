const cloudinary = require('cloudinary').v2;
const streamifier = require('streamifier');

// Configure Cloudinary with environment variables
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

/**
 * Upload a buffer (from multer) to Cloudinary
 * @param {Buffer} buffer - The image buffer
 * @param {Object} options - Cloudinary upload options (folder, public_id, etc.)
 * @returns {Promise<Object>} - Cloudinary upload result
 */
const uploadBuffer = (buffer, options = {}) => {
  return new Promise((resolve, reject) => {
    // Default every ordinary image upload (logos, covers, service/car/room
    // photos, portfolio) to Cloudinary's automatic quality + format
    // optimization -- this serves a compressed, modern format (e.g. WebP)
    // to each browser automatically, with no visible quality loss, cutting
    // page-load size substantially. Skipped when the caller already
    // specifies their own transformation, or explicitly sets resource_type
    // (as payments.js does for proof-of-payment uploads, which can be a
    // PDF or any other file type -- those should never be transformed).
    const shouldAutoOptimize = !options.transformation && !options.resource_type;
    const uploadStream = cloudinary.uploader.upload_stream(
      {
        folder: options.folder || 'localink',
        public_id: options.public_id || undefined,
        transformation: options.transformation || (shouldAutoOptimize ? [{ quality: 'auto', fetch_format: 'auto' }] : []),
        ...options,
      },
      (error, result) => {
        if (error) reject(error);
        else resolve(result);
      }
    );
    streamifier.createReadStream(buffer).pipe(uploadStream);
  });
};

module.exports = { cloudinary, uploadBuffer };