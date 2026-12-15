const sql = require('mssql');

module.exports = async function (context, req) {
  context.res = { headers: { 'Content-Type': 'application/json' } };

  try {
    const pool = await sql.connect(process.env.SqlConnectionString || process.env.DATABASE_URL);

    let body = req.body || {};
    if (typeof body === 'string') {
      try { body = JSON.parse(body); } catch (e) {}
    }

    // Read active user ID from header, request body, query, or recruiters array fallback
    const headerUserId = req.headers['x-user-id'];
    const bodyUserId = body.userId || body.recruiterId || body.createdByUserId;
    const queryUserId = req.query && req.query.userId;
    const recruiterUserId = (Array.isArray(body.recruiters) && body.recruiters[0])
      ? (typeof body.recruiters[0] === 'object' ? body.recruiters[0].id : body.recruiters[0])
      : null;

    const rawUserId = headerUserId || bodyUserId || queryUserId || recruiterUserId;
    const activeUserId = rawUserId ? parseInt(rawUserId, 10) : null;

    // ==========================================
    // GET ROLES
    // ==========================================
    if (req.method === 'GET') {
      const { positionId, clientId, id, search, status, stage, myRoles } = req.query;

      let query =
        'SELECT ' +
        '  r.RoleID, ' +
        '  r.PositionID, ' +
        '  r.ClientID, ' +
        '  r.SeniorityLevel, ' +
        '  r.MinEducation, ' +
        '  r.FieldOfStudy, ' +
        '  r.MinYearsExperience, ' +
        '  r.Location, ' +
        '  r.WorkModel, ' +
        '  r.RateBudgetMin, ' +
        '  r.RateBudgetMax, ' +
        '  r.Status, ' +
        '  r.CreatedByUserID, ' +
        '  r.CreatedDate, ' +
        '  p.PositionTitle, ' +
        '  c.ClientName, ' +
        '  rec.RecruiterInitials, ' +
        '  rec.RecruiterIDs, ' +
        '  skReq.RequiredSkills, ' +
        '  skNice.NiceToHaveSkills, ' +
        '  cert.RequiredCertifications, ' +
        '  ISNULL(cand.CandidateCount, 0) AS CandidateCount ' +
        'FROM dbo.Roles r ' +
        'LEFT JOIN dbo.Positions p ON r.PositionID = p.PositionID ' +
        'LEFT JOIN dbo.Clients c ON r.ClientID = c.ClientID ' +

        // Recruiters Aggregation
        'OUTER APPLY ( ' +
        '  SELECT ' +
        '    STRING_AGG(CAST(ISNULL(u.AvatarInitials, \'\') AS NVARCHAR(10)), \',\') AS RecruiterInitials, ' +
        '    STRING_AGG(CAST(u.UserID AS VARCHAR(10)), \',\') AS RecruiterIDs ' +
        '  FROM dbo.RoleRecruiters rr ' +
        '  JOIN dbo.Users u ON rr.UserID = u.UserID ' +
        '  WHERE rr.RoleID = r.RoleID ' +
        ') rec ' +

        // Candidate Count Aggregation
        'OUTER APPLY ( ' +
        '  SELECT COUNT(DISTINCT app.RecruitID) AS CandidateCount ' +
        '  FROM dbo.Applications app ' +
        '  WHERE app.RoleID = r.RoleID ' +
        ') cand ' +

        // Required Skills Aggregation
        'OUTER APPLY ( ' +
        '  SELECT STRING_AGG( ' +
        '    CONCAT(sl.SkillName, CASE WHEN rs.MinYears > 0 THEN CONCAT(\' (\', CAST(rs.MinYears AS VARCHAR(10)), \' yrs)\') ELSE \'\' END), ' +
        '    \', \' ' +
        '  ) AS RequiredSkills ' +
        '  FROM dbo.RoleSkills rs ' +
        '  JOIN dbo.SkillLibrary sl ON rs.SkillID = sl.SkillID ' +
        '  WHERE rs.RoleID = r.RoleID AND rs.IsRequired = 1 ' +
        ') skReq ' +

        // Nice-To-Have Skills Aggregation
        'OUTER APPLY ( ' +
        '  SELECT STRING_AGG( ' +
        '    CONCAT(sl.SkillName, CASE WHEN rs.MinYears > 0 THEN CONCAT(\' (\', CAST(rs.MinYears AS VARCHAR(10)), \' yrs)\') ELSE \'\' END), ' +
        '    \', \' ' +
        '  ) AS NiceToHaveSkills ' +
        '  FROM dbo.RoleSkills rs ' +
        '  JOIN dbo.SkillLibrary sl ON rs.SkillID = sl.SkillID ' +
        '  WHERE rs.RoleID = r.RoleID AND (rs.IsRequired = 0 OR rs.IsRequired IS NULL) ' +
        ') skNice ' +

        // Certifications Aggregation
        'OUTER APPLY ( ' +
        '  SELECT STRING_AGG(rc.CertificationName, \', \') AS RequiredCertifications ' +
        '  FROM dbo.RoleCertifications rc ' +
        '  WHERE rc.RoleID = r.RoleID ' +
        ') cert ';

      let whereConditions = [];

      if (id) {
        whereConditions.push('r.RoleID = @RoleID');
      } else {
        if (positionId) whereConditions.push('r.PositionID = @PositionID');
        if (clientId) whereConditions.push('r.ClientID = @ClientID');

        const targetStatus = status || stage;
        if (targetStatus && targetStatus !== 'All' && !targetStatus.startsWith('Status:')) {
          whereConditions.push('r.Status = @Status');
        }

        if (search && search.trim() !== '') {
          whereConditions.push('(p.PositionTitle LIKE @Search OR c.ClientName LIKE @Search OR CAST(r.RoleID AS NVARCHAR(20)) LIKE @SearchClean)');
        }

        if (myRoles === 'true' && activeUserId) {
          whereConditions.push('EXISTS (SELECT 1 FROM dbo.RoleRecruiters myRR WHERE myRR.RoleID = r.RoleID AND myRR.UserID = @ActiveUserID)');
        }
      }

      if (whereConditions.length > 0) {
        query += 'WHERE ' + whereConditions.join(' AND ') + ' ';
      }

      query += 'ORDER BY r.RoleID DESC';

      const request = pool.request();
      if (id) {
        request.input('RoleID', sql.Int, parseInt(id, 10));
      } else {
        if (positionId) request.input('PositionID', sql.Int, parseInt(positionId, 10));
        if (clientId) request.input('ClientID', sql.Int, parseInt(clientId, 10));

        const targetStatus = status || stage;
        if (targetStatus && targetStatus !== 'All' && !targetStatus.startsWith('Status:')) {
          request.input('Status', sql.NVarChar(50), targetStatus);
        }

        if (search && search.trim() !== '') {
          const cleanSearch = search.trim();
          const digitsOnly = cleanSearch.replace(/[^0-9]/g, '');
          request.input('Search', sql.NVarChar(100), `%${cleanSearch}%`);
          request.input('SearchClean', sql.NVarChar(100), `%${digitsOnly || cleanSearch}%`);
        }

        if (myRoles === 'true' && activeUserId) {
          request.input('ActiveUserID', sql.Int, activeUserId);
        }
      }

      const result = await request.query(query);
      context.res.status = 200;
      context.res.body = JSON.stringify(result.recordset || []);
      return;
    }

    // ==========================================
    // ACTION HANDLERS (JOIN AS CO-RECRUITER, ETC.)
    // ==========================================
    const action = (body.action || req.query.action || '').trim();
    if ((req.method === 'POST' || req.method === 'PUT') && action) {
      try {
        if (action === 'join' || action === 'joinAsCoRecruiter' || action === 'addRecruiter') {
          const targetRoleId = parseInt(body.roleId || req.query.roleId || req.query.id, 10);
          const targetUserId = parseInt(
            body.userId || body.recruiterId || req.headers['x-user-id'] || req.query.userId,
            10
          );

          if (!targetRoleId || isNaN(targetRoleId) || !targetUserId || isNaN(targetUserId)) {
            context.res.status = 400;
            context.res.body = JSON.stringify({ message: "Valid RoleID and UserID are required." });
            return;
          }

          await pool.request()
            .input('RoleID', sql.Int, targetRoleId)
            .input('UserID', sql.Int, targetUserId)
            .query(`
              IF NOT EXISTS (SELECT 1 FROM dbo.RoleRecruiters WHERE RoleID = @RoleID AND UserID = @UserID)
              BEGIN
                INSERT INTO dbo.RoleRecruiters (RoleID, UserID)
                VALUES (@RoleID, @UserID);
              END
            `);

          context.res.status = 200;
          context.res.body = JSON.stringify({ message: "Joined role as co-recruiter successfully." });
          return;
        }
      } catch (actionErr) {
        context.log.error("Roles Action Error:", actionErr);
        context.res.status = 500;
        context.res.body = JSON.stringify({
          message: "Server error handling action",
          error: actionErr.message
        });
        return;
      }
    }

    // ==========================================
    // POST NEW ROLE
    // ==========================================
    if (req.method === 'POST') {
      const {
        positionId, clientId, seniority, education, fieldOfStudy,
        minExperience, location, workModel, rateMin, rateMax,
        recruiters, reqSkills, niceSkills, certifications
      } = body;

      if (!positionId || !clientId) {
        context.res.status = 400;
        context.res.body = JSON.stringify({ message: "Position and Client are required." });
        return;
      }

      if (!activeUserId || isNaN(activeUserId)) {
        context.res.status = 400;
        context.res.body = JSON.stringify({ message: "Missing or invalid User ID. Please log in again." });
        return;
      }

      const userCheck = await pool.request()
        .input('CheckUserID', sql.Int, activeUserId)
        .query('SELECT TOP 1 UserID FROM dbo.Users WHERE UserID = @CheckUserID');

      if (!userCheck.recordset || userCheck.recordset.length === 0) {
        context.res.status = 400;
        context.res.body = JSON.stringify({
          message: `User with ID ${activeUserId} does not exist in dbo.Users. Please re-authenticate.`
        });
        return;
      }

      const transaction = new sql.Transaction(pool);
      await transaction.begin();

      try {
        const insertRoleQuery =
          'INSERT INTO dbo.Roles ' +
          '  (PositionID, ClientID, SeniorityLevel, MinEducation, FieldOfStudy, MinYearsExperience, Location, WorkModel, RateBudgetMin, RateBudgetMax, Status, CreatedByUserID, CreatedDate) ' +
          'OUTPUT INSERTED.RoleID ' +
          'VALUES ' +
          '  (@PositionID, @ClientID, @SeniorityLevel, @MinEducation, @FieldOfStudy, @MinYearsExperience, @Location, @WorkModel, @RateBudgetMin, @RateBudgetMax, @Status, @CreatedByUserID, @CreatedDate)';

        const roleReq = new sql.Request(transaction);
        const roleResult = await roleReq
          .input('PositionID', sql.Int, parseInt(positionId, 10))
          .input('ClientID', sql.Int, parseInt(clientId, 10))
          .input('SeniorityLevel', sql.NVarChar(100), seniority || 'Mid')
          .input('MinEducation', sql.NVarChar(200), education || 'None')
          .input('FieldOfStudy', sql.NVarChar(300), fieldOfStudy || null)
          .input('MinYearsExperience', sql.Int, minExperience ? parseInt(minExperience, 10) : 0)
          .input('Location', sql.NVarChar(300), location || null)
          .input('WorkModel', sql.NVarChar(100), workModel || 'Hybrid')
          .input('RateBudgetMin', sql.Decimal(18, 2), rateMin ? parseFloat(rateMin) : null)
          .input('RateBudgetMax', sql.Decimal(18, 2), rateMax ? parseFloat(rateMax) : null)
          .input('Status', sql.NVarChar(40), 'Active')
          .input('CreatedByUserID', sql.Int, activeUserId)
          .input('CreatedDate', sql.DateTime, new Date())
          .query(insertRoleQuery);

        const newRoleId = roleResult.recordset[0].RoleID;

        // Save Required Skills
        if (Array.isArray(reqSkills) && reqSkills.length > 0) {
          for (const item of reqSkills) {
            const skillId = typeof item === 'object' ? parseInt(item.id, 10) : parseInt(item, 10);
            const minYears = typeof item === 'object' && item.years ? parseInt(item.years, 10) : 0;

            if (!isNaN(skillId)) {
              const skillReq = new sql.Request(transaction);
              await skillReq
                .input('RoleID', sql.Int, newRoleId)
                .input('SkillID', sql.Int, skillId)
                .input('IsRequired', sql.Bit, 1)
                .input('MinYears', sql.Int, !isNaN(minYears) ? minYears : 0)
                .query('INSERT INTO dbo.RoleSkills (RoleID, SkillID, IsRequired, MinYears) VALUES (@RoleID, @SkillID, @IsRequired, @MinYears)');
            }
          }
        }

        // Save Nice-To-Have Skills
        if (Array.isArray(niceSkills) && niceSkills.length > 0) {
          for (const item of niceSkills) {
            const skillId = typeof item === 'object' ? parseInt(item.id, 10) : parseInt(item, 10);
            const minYears = typeof item === 'object' && item.years ? parseInt(item.years, 10) : 0;

            if (!isNaN(skillId)) {
              const skillReq = new sql.Request(transaction);
              await skillReq
                .input('RoleID', sql.Int, newRoleId)
                .input('SkillID', sql.Int, skillId)
                .input('IsRequired', sql.Bit, 0)
                .input('MinYears', sql.Int, !isNaN(minYears) ? minYears : 0)
                .query('INSERT INTO dbo.RoleSkills (RoleID, SkillID, IsRequired, MinYears) VALUES (@RoleID, @SkillID, @IsRequired, @MinYears)');
            }
          }
        }

        // Save Certifications
        if (Array.isArray(certifications) && certifications.length > 0) {
          for (const item of certifications) {
            const certName = typeof item === 'object' ? (item.label || item.name || item.id) : String(item);
            if (certName) {
              const certReq = new sql.Request(transaction);
              await certReq
                .input('RoleID', sql.Int, newRoleId)
                .input('CertificationName', sql.NVarChar(200), certName)
                .query('INSERT INTO dbo.RoleCertifications (RoleID, CertificationName) VALUES (@RoleID, @CertificationName)');
            }
          }
        }

        // Extract Recruiter IDs safely
        let recruiterIdsList = [];
        if (Array.isArray(recruiters) && recruiters.length > 0) {
          recruiterIdsList = recruiters.map(item => typeof item === 'object' ? parseInt(item.id, 10) : parseInt(item, 10)).filter(id => !isNaN(id));
        }

        // Ensure active creator is linked
        if (!recruiterIdsList.includes(activeUserId)) {
          recruiterIdsList.push(activeUserId);
        }

        // Save Assigned Recruiters safely into dbo.RoleRecruiters
        for (const recUserId of recruiterIdsList) {
          const recReq = new sql.Request(transaction);
          await recReq
            .input('RoleID', sql.Int, newRoleId)
            .input('UserID', sql.Int, recUserId)
            .query(`
              IF NOT EXISTS (SELECT 1 FROM dbo.RoleRecruiters WHERE RoleID = @RoleID AND UserID = @UserID)
              BEGIN
                INSERT INTO dbo.RoleRecruiters (RoleID, UserID) VALUES (@RoleID, @UserID);
              END
            `);
        }

        await transaction.commit();

        context.res.status = 201;
        context.res.body = JSON.stringify({ message: "Role created successfully", roleId: newRoleId });
        return;

      } catch (txError) {
        await transaction.rollback();
        throw txError;
      }
    }

  } catch (error) {
    context.log.error("Roles API Error:", error);
    context.res.status = 500;
    context.res.body = JSON.stringify({
      message: "Server error",
      error: error.message
    });
  }
};