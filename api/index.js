// Vercel serverless entry point. vercel.json rewrites /api/<anything> to /api/index?__path=<anything>.
const { handle } = require('../lib/api');

module.exports = async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const sub = url.searchParams.get('__path');
  const pathname = sub != null ? '/api/' + sub : url.pathname;
  await handle(req, res, pathname);
};
