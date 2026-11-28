export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export function errorHandler(err, _req, res, _next) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message, ...err.extra });
  }
  // Penolakan aturan bisnis dari trigger database (raise exception ... errcode P0001).
  if (err?.code === 'P0001') {
    return res.status(409).json({ error: err.message });
  }
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'JSON tidak valid' });
  }
  console.error(err);
  res.status(500).json({ error: 'Terjadi kesalahan server' });
}
