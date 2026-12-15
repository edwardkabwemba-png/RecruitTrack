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

    // GET Request: Retrieve all sources (Allowed for dropdowns)
    if (req.method === 'GET') {
      const result = await pool.request().query(`
        SELECT SourceID, SourceName 
        FROM dbo.Sources 
        ORDER BY SourceName ASC
      `);
      
      context.res.status = 200;
      context.res.body = JSON.stringify(result.recordset || []);
      return;
    }

    // POST Request: Insert a new source (Admin Only)
    if (req.method === 'POST') {
      const { SourceName, sourceName } = req.body || {};
      const nameToSave = (SourceName || sourceName || '').trim();

      if (!nameToSave) {
        context.res.status = 400;
        context.res.body = JSON.stringify({ message: "SourceName is required and cannot be empty." });
        return;
      }

      await pool.request()
        .input('SourceName', sql.NVarChar(150), nameToSave)
        .query(`
          INSERT INTO dbo.Sources (SourceName) 
          VALUES (@SourceName)
        `);

      context.res.status = 201;
      context.res.body = JSON.stringify({ message: "Source added successfully." });
      return;
    }

    // DELETE Request: Delete source by ID (Admin Only)
    if (req.method === 'DELETE') {
      const sourceId = (context.bindingData && context.bindingData.id) || req.query.id;

      if (!sourceId) {
        context.res.status = 400;
        context.res.body = JSON.stringify({ message: "Source ID is required for deletion." });
        return;
      }

      const result = await pool.request()
        .input('SourceID', sql.Int, parseInt(sourceId, 10))
        .query(`
          DELETE FROM dbo.Sources 
          WHERE SourceID = @SourceID
        `);

      if (result.rowsAffected[0] === 0) {
        context.res.status = 404;
        context.res.body = JSON.stringify({ message: "Source record not found." });
        return;
      }

      context.res.status = 200;
      context.res.body = JSON.stringify({ message: "Source deleted successfully." });
      return;
    }

    // Fallback for unsupported methods
    context.res.status = 405;
    context.res.body = JSON.stringify({ message: "Method Not Allowed" });

  } catch (error) {
    context.log.error("Sources API Error:", error);
    context.res.status = 500;
    context.res.body = JSON.stringify({ message: "Server error", error: error.message });
  }
};