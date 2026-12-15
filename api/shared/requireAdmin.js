const sql = require('mssql');

async function requireAdmin(pool, req) {
  const rawUserId = req.headers['x-user-id'] || (req.query && req.query.userId);
  const userId = parseInt(rawUserId, 10);

  if (!userId || isNaN(userId)) {
    return { allowed: false, status: 401, message: 'Authentication required.' };
  }

  const res = await pool.request()
    .input('UserID', sql.Int, userId)
    .query('SELECT TOP 1 Role, IsActive FROM dbo.Users WHERE UserID = @UserID');

  const user = res.recordset && res.recordset[0];
  if (!user || user.IsActive === false || user.IsActive === 0) {
    return { allowed: false, status: 403, message: 'Account is inactive or not found.' };
  }

  const role = String(user.Role || '').trim().toLowerCase();
  if (role !== 'admin') {
    return { allowed: false, status: 403, message: 'Access denied. Administrator privileges required.' };
  }

  return { allowed: true, userId };
}

module.exports = { requireAdmin };