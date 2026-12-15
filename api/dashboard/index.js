const sql = require('mssql');

module.exports = async function (context, req) {
  context.res = { headers: { 'Content-Type': 'application/json' } };

  try {
    const connectionString = process.env.SqlConnectionString || process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error("SqlConnectionString is not configured in Azure settings.");
    }

    const pool = await sql.connect(connectionString);

    // Read logged in user ID and search term
    const rawUserId = req.headers['x-user-id'] || req.query.userId || 1;
    const currentUserId = parseInt(rawUserId, 10) || 1;
    const searchTerm = (req.query.search || req.query.q || '').trim();

    // 1. Fetch Current User Details safely
    let currentUser = { name: "Test User", role: "Recruiter" };
    try {
      const userRes = await pool.request()
        .input('UserID', sql.Int, currentUserId)
        .query("SELECT UserID, FullName, Role FROM dbo.Users WHERE UserID = @UserID");

      if (userRes.recordset.length > 0 && userRes.recordset[0].FullName) {
        currentUser.name = userRes.recordset[0].FullName;
        currentUser.role = userRes.recordset[0].Role || "Recruiter";
      }
    } catch (uErr) {
      context.log.warn("User lookup non-fatal error:", uErr.message);
    }

    // 2. Fetch Roles where user is Lead/Co-Recruiter (dbo.RoleRecruiters), Creator, or has Applications
    let rolesWhereClause = `
      WHERE (
        EXISTS (SELECT 1 FROM dbo.RoleRecruiters rr WHERE rr.RoleID = r.RoleID AND rr.UserID = @RecruiterUserID)
        OR r.CreatedByUserID = @RecruiterUserID
        OR a.RecruiterUserID = @RecruiterUserID
      )
    `;

    if (searchTerm) {
      rolesWhereClause += " AND (p.PositionTitle LIKE @Search OR c.ClientName LIKE @Search OR EXISTS (SELECT 1 FROM dbo.Recruits rec INNER JOIN dbo.Applications app ON rec.RecruitID = app.RecruitID WHERE app.RoleID = r.RoleID AND (rec.FirstName LIKE @Search OR rec.Surname LIKE @Search)))";
    } else {
      rolesWhereClause += " AND ISNULL(r.Status, 'Active') = 'Active'";
    }

    const rolesQuery = `
      SELECT 
        r.RoleID,
        ISNULL(r.Status, 'Active') AS Status,
        p.PositionTitle,
        c.ClientName,
        skReq.RequiredSkills,
        COUNT(a.ApplicationID) AS TotalCandidates,

        -- All Pipeline Stage Counts (excluding failed candidates from active stages)
        ISNULL(SUM(CASE WHEN (a.LifecycleStage = 'Sourced' OR a.LifecycleStage LIKE '%Sourced%') AND ISNULL(a.IsFailed, 0) = 0 THEN 1 ELSE 0 END), 0) AS SourcedCount,
        ISNULL(SUM(CASE WHEN (a.LifecycleStage LIKE '%Discussion%' OR a.LifecycleStage = 'In Discussion') AND ISNULL(a.IsFailed, 0) = 0 THEN 1 ELSE 0 END), 0) AS InDiscussionCount,
        ISNULL(SUM(CASE WHEN (a.LifecycleStage = 'Screened' OR a.LifecycleStage LIKE '%Screened%') AND ISNULL(a.IsFailed, 0) = 0 THEN 1 ELSE 0 END), 0) AS ScreenedCount,
        ISNULL(SUM(CASE WHEN (a.LifecycleStage LIKE '%CV%' OR a.LifecycleStage = 'CV Prepared') AND ISNULL(a.IsFailed, 0) = 0 THEN 1 ELSE 0 END), 0) AS CvPreparedCount,
        ISNULL(SUM(CASE WHEN (a.LifecycleStage LIKE '%Interview%' OR a.LifecycleStage = 'Interviewed') AND ISNULL(a.IsFailed, 0) = 0 THEN 1 ELSE 0 END), 0) AS InterviewedCount,
        ISNULL(SUM(CASE WHEN (a.LifecycleStage LIKE '%Offer%' OR a.LifecycleStage = 'Offer Sent') AND ISNULL(a.IsFailed, 0) = 0 THEN 1 ELSE 0 END), 0) AS OfferSentCount,
        ISNULL(SUM(CASE WHEN (a.LifecycleStage = 'Hired' OR a.LifecycleStage LIKE '%Hired%') AND ISNULL(a.IsFailed, 0) = 0 THEN 1 ELSE 0 END), 0) AS HiredCount,
        
        -- Failed / Not Successful Candidate Aggregation
        ISNULL(SUM(CASE WHEN ISNULL(a.IsFailed, 0) = 1 OR a.LifecycleStage LIKE '%Not Successful%' OR a.LifecycleStage LIKE '%Failed%' THEN 1 ELSE 0 END), 0) AS UnsuccessfulCount

      FROM dbo.Roles r
      LEFT JOIN dbo.Positions p ON r.PositionID = p.PositionID
      LEFT JOIN dbo.Clients c ON r.ClientID = c.ClientID
      LEFT JOIN dbo.Applications a ON r.RoleID = a.RoleID

      -- Aggregate Required Skills for Dashboard Cards/Tables
      OUTER APPLY (
        SELECT STRING_AGG(
          CONCAT(sl.SkillName, CASE WHEN rs.MinYears > 0 THEN CONCAT(' (', CAST(rs.MinYears AS VARCHAR(10)), ' yrs)') ELSE '' END),
          ', '
        ) AS RequiredSkills
        FROM dbo.RoleSkills rs
        JOIN dbo.SkillLibrary sl ON rs.SkillID = sl.SkillID
        WHERE rs.RoleID = r.RoleID AND rs.IsRequired = 1
      ) skReq

      ${rolesWhereClause}
      GROUP BY r.RoleID, r.Status, p.PositionTitle, c.ClientName, skReq.RequiredSkills
      ORDER BY r.RoleID DESC;
    `;

    const rolesRequest = pool.request().input('RecruiterUserID', sql.Int, currentUserId);
    if (searchTerm) {
      rolesRequest.input('Search', sql.NVarChar(150), `%${searchTerm}%`);
    }
    const rolesRes = await rolesRequest.query(rolesQuery);

    // 3. Fetch Candidates with IsFailed Flag and LifecycleStage
    let candidatesWhereClause = `
      WHERE (
        a.RecruiterUserID = @RecruiterUserID
        OR EXISTS (SELECT 1 FROM dbo.RoleRecruiters rr WHERE rr.RoleID = a.RoleID AND rr.UserID = @RecruiterUserID)
      )
    `;

    if (searchTerm) {
      candidatesWhereClause += " AND (r.FirstName LIKE @Search OR r.Surname LIKE @Search OR p.PositionTitle LIKE @Search)";
    } else {
      candidatesWhereClause += " AND ISNULL(ro.Status, 'Active') = 'Active'";
    }

    const candidatesQuery = `
      SELECT 
        r.RecruitID,
        r.FirstName,
        r.Surname,
        p.PositionTitle,
        c.ClientName,
        a.DateSourced,
        ISNULL(a.LifecycleStage, 'Sourced') AS Stage,
        ISNULL(a.LifecycleStage, 'Sourced') AS LifecycleStage,
        ISNULL(a.IsFailed, 0) AS IsFailed,
        (CASE WHEN a.DocCvStatus = 'Uploaded' THEN 1 ELSE 0 END +
         CASE WHEN a.DocIdStatus = 'Uploaded' THEN 1 ELSE 0 END +
         CASE WHEN a.DocPaySlipsStatus > 0 THEN 1 ELSE 0 END +
         CASE WHEN a.DocCertsStatus = 'Uploaded' THEN 1 ELSE 0 END +
         CASE WHEN a.DocDegreesStatus = 'Uploaded' THEN 1 ELSE 0 END) AS DocsCompleted
      FROM dbo.Recruits r
      INNER JOIN dbo.Applications a ON r.RecruitID = a.RecruitID
      LEFT JOIN dbo.Roles ro ON a.RoleID = ro.RoleID
      LEFT JOIN dbo.Positions p ON ro.PositionID = p.PositionID
      LEFT JOIN dbo.Clients c ON ro.ClientID = c.ClientID
      ${candidatesWhereClause}
      ORDER BY r.RecruitID DESC;
    `;

    const candidatesRequest = pool.request().input('RecruiterUserID', sql.Int, currentUserId);
    if (searchTerm) {
      candidatesRequest.input('Search', sql.NVarChar(150), `%${searchTerm}%`);
    }
    const candidatesRes = await candidatesRequest.query(candidatesQuery);

    context.res.status = 200;
    context.res.body = JSON.stringify({
      currentUser: currentUser,
      roles: rolesRes.recordset || [],
      candidates: candidatesRes.recordset || []
    });

  } catch (error) {
    context.log.error("Dashboard API Error:", error.message);
    context.res.status = 500;
    context.res.body = JSON.stringify({ 
      message: "Database query execution error.", 
      error: error.message 
    });
  }
};