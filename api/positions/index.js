const sql = require('mssql');
const { requireAdmin } = require('../shared/requireAdmin');

module.exports = async function (context, req) {
  context.res = { headers: { 'Content-Type': 'application/json' } };

  try {
    const pool = await sql.connect(process.env.SqlConnectionString || process.env.DATABASE_URL);

    // Enforce Admin-only access for all write operations (POST, PUT, DELETE)
    if (req.method !== 'GET') {
      const auth = await requireAdmin(pool, req);
      if (!auth.allowed) {
        context.res.status = auth.status;
        context.res.body = JSON.stringify({ message: auth.message, error: auth.message });
        return;
      }
    }

    // GET Request: Retrieve all positions (Allowed for dropdowns)
    if (req.method === 'GET') {
      const result = await pool.request().query(`
        SELECT PositionID, PositionTitle, Classification, IsActive 
        FROM dbo.Positions 
        ORDER BY PositionTitle ASC
      `);
      context.res.status = 200;
      context.res.body = JSON.stringify(result.recordset || []);
      return;
    }

    // POST Request: Insert a new position (Admin Only)
    if (req.method === 'POST') {
      const { positionTitle, classification } = req.body || {};

      if (!positionTitle || !classification) {
        context.res.status = 400;
        context.res.body = JSON.stringify({ message: "Position Title and Classification are required." });
        return;
      }

      await pool.request()
        .input('PositionTitle', sql.NVarChar(150), positionTitle)
        .input('Classification', sql.NVarChar(100), classification)
        .query(`
          INSERT INTO dbo.Positions (PositionTitle, Classification, IsActive) 
          VALUES (@PositionTitle, @Classification, 1)
        `);

      context.res.status = 201;
      context.res.body = JSON.stringify({ message: "Position added successfully." });
      return;
    }

    context.res.status = 405;
    context.res.body = JSON.stringify({ message: "Method not allowed." });

  } catch (error) {
    context.log.error("Positions API Error:", error);
    context.res.status = 500;
    context.res.body = JSON.stringify({ message: "Server error", error: error.message });
  }
};