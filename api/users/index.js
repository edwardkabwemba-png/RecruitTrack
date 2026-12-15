const sql = require('mssql');
const crypto = require('crypto');
const { requireAdmin } = require('../shared/requireAdmin');

// SHA-256 helper matching the login endpoint
function hashPasswordSHA256(password) {
  return crypto.createHash('sha256').update(password).digest('hex');
}

module.exports = async function (context, req) {
  context.res = { headers: { 'Content-Type': 'application/json' } };

  try {
    const pool = await sql.connect(process.env.SqlConnectionString || process.env.DATABASE_URL);

    // Block all non-admin access to dbo.Users
    const auth = await requireAdmin(pool, req);
    if (!auth.allowed) {
      context.res.status = auth.status;
      context.res.body = JSON.stringify({ message: auth.message });
      return;
    }

    if (req.method === 'GET') {
      const result = await pool.request().query(`
        SELECT 
          UserID, 
          FullName, 
          Email, 
          ISNULL(Role, 'Recruiter') AS Role, 
          ISNULL(AvatarInitials, 'U') AS AvatarInitials, 
          ISNULL(IsActive, 1) AS IsActive 
        FROM dbo.Users 
        ORDER BY UserID DESC
      `);
      
      context.res.status = 200;
      context.res.body = JSON.stringify(result.recordset || []);
      return;
    }

    if (req.method === 'POST') {
      const { fullName, email, role, password } = req.body || {};

      if (!fullName || !email || !password) {
        context.res.status = 400;
        context.res.body = JSON.stringify({ message: "Full Name, Email, and Password are required." });
        return;
      }

      // Hash password using SHA-256 (64 characters)
      const passwordHash = hashPasswordSHA256(password);

      // Generate initials from Full Name
      const initials = fullName
        .split(' ')
        .filter(n => n)
        .map(n => n[0].toUpperCase())
        .slice(0, 2)
        .join('');

      await pool.request()
        .input('FullName', sql.NVarChar(100), fullName)
        .input('Email', sql.NVarChar(150), email)
        .input('PasswordHash', sql.NVarChar(100), passwordHash)
        .input('Role', sql.NVarChar(50), role || 'Recruiter')
        .input('AvatarInitials', sql.NVarChar(5), initials)
        .input('IsActive', sql.Bit, 1)
        .query(`
          INSERT INTO dbo.Users (FullName, Email, PasswordHash, Role, AvatarInitials, IsActive)
          VALUES (@FullName, @Email, @PasswordHash, @Role, @AvatarInitials, @IsActive)
        `);

      context.res.status = 201;
      context.res.body = JSON.stringify({ message: "User created successfully." });
      return;
    }

    context.res.status = 405;
    context.res.body = JSON.stringify({ message: "Method not allowed." });

  } catch (error) {
    context.log.error("Users API Error:", error);
    context.res.status = 500;
    context.res.body = JSON.stringify({ message: "Server error", error: error.message });
  }
};