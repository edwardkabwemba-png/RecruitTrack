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

    // GET ALL CERTIFICATIONS (Allowed for dropdowns)
    if (req.method === 'GET') {
      const result = await pool.request().query(`
        SELECT 
          CertID,
          CertName, 
          ISNULL(Issuer, 'N/A') AS Issuer,
          ISNULL(Category, 'General') AS Category 
        FROM dbo.CertificationLibrary 
        ORDER BY CertName ASC
      `);
      
      context.res.status = 200;
      context.res.body = JSON.stringify(result.recordset || []);
      return;
    }

    // POST NEW CERTIFICATION (Admin Only)
    if (req.method === 'POST') {
      const { certName, issuer, category } = req.body || {};

      if (!certName) {
        context.res.status = 400;
        context.res.body = JSON.stringify({ message: "Certification Name is required." });
        return;
      }

      await pool.request()
        .input('CertName', sql.NVarChar(150), certName)
        .input('Issuer', sql.NVarChar(150), issuer || 'N/A')
        .input('Category', sql.NVarChar(100), category || 'General')
        .query(`
          INSERT INTO dbo.CertificationLibrary (CertName, Issuer, Category) 
          VALUES (@CertName, @Issuer, @Category)
        `);

      context.res.status = 201;
      context.res.body = JSON.stringify({ message: "Certification added successfully." });
      return;
    }

    context.res.status = 405;
    context.res.body = JSON.stringify({ message: "Method not allowed." });

  } catch (error) {
    context.log.error("Certifications API Error:", error);
    context.res.status = 500;
    context.res.body = JSON.stringify({ message: "Server error", error: error.message });
  }
};