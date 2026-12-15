const sql = require('mssql');
const crypto = require('crypto');

// Helper function to hash input using SHA-256
function hashPasswordSHA256(password) {
  return crypto.createHash('sha256').update(password).digest('hex');
}

module.exports = async function (context, req) {
  context.res = { headers: { 'Content-Type': 'application/json' } };

  try {
    const { email, password } = req.body || {};

    if (!email || !password) {
      context.res.status = 400;
      context.res.body = JSON.stringify({ message: "Email and password are required." });
      return;
    }

    const connectionString = process.env.SqlConnectionString || process.env.DATABASE_URL;
    const pool = await sql.connect(connectionString);
    const result = await pool.request()
      .input('Email', sql.NVarChar(150), email.trim())
      .query(`
        SELECT TOP 1
          UserID,
          Email,
          PasswordHash,
          FullName,
          ISNULL(Role, 'Recruiter') AS Role,
          AvatarInitials,
          ISNULL(IsActive, 1) AS IsActive
        FROM dbo.Users
        WHERE LOWER(Email) = LOWER(@Email)
      `);

    if (result.recordset.length === 0) {
      context.res.status = 401;
      context.res.body = JSON.stringify({ message: "Invalid email or password." });
      return;
    }

    const user = result.recordset[0];

    if (user.IsActive === false || user.IsActive === 0) {
      context.res.status = 403;
      context.res.body = JSON.stringify({ message: "Your account is inactive. Please contact an administrator." });
      return;
    }

    // Hash the incoming plain-text password using SHA-256
    const inputHash = hashPasswordSHA256(password);

    // Compare the generated hex string directly against the stored SQL value
    if (inputHash.toLowerCase() !== String(user.PasswordHash || '').toLowerCase()) {
      context.res.status = 401;
      context.res.body = JSON.stringify({ message: "Invalid email or password." });
      return;
    }

    const userPayload = {
      id: user.UserID,
      userId: user.UserID,
      email: user.Email,
      name: user.FullName,
      fullName: user.FullName,
      role: user.Role,
      avatarInitials: user.AvatarInitials || ''
    };

    // Success response
    context.res.status = 200;
    context.res.body = JSON.stringify({
      message: "Login successful",
      role: user.Role,
      user: userPayload
    });

  } catch (error) {
    context.log.error("Login API Error:", error);
    context.res.status = 500;
    context.res.body = JSON.stringify({ message: "Server error", error: error.message });
  }
};