// Small shared helpers for request validation.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUUID(value) {
  return typeof value === 'string' && UUID_RE.test(value);
}

// Only allow absolute http(s) URLs -- blocks javascript:/data: URLs from
// ending up in an <a href> or <img src>.
function isHttpUrl(value) {
  if (typeof value !== 'string') return false;
  try {
    const u = new URL(value);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch (e) {
    return false;
  }
}

// Express 4 does not catch rejected promises from async handlers -- an
// unguarded DB error leaves the request hanging until the client times out.
// Wrapping a handler forwards any rejection to the global error handler.
function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

module.exports = { isUUID, isHttpUrl, asyncHandler };
