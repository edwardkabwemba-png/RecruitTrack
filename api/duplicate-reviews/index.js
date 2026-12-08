const sql = require('mssql');

const safeParseInt = (val) => {
  if (val === null || val === undefined || val === '') return null;
  const parsed = parseInt(val, 10);
  return isNaN(parsed) ? null : parsed;
};

async function ensureQueueSchema(pool) {
  await pool.request().query(`
    IF OBJECT_ID('dbo.DuplicateReviewQueue', 'U') IS NULL
    BEGIN
      CREATE TABLE dbo.DuplicateReviewQueue (
        ReviewID INT IDENTITY(1,1) PRIMARY KEY,
        CandidateID_A INT NOT NULL,
        CandidateID_B INT NULL,
        MatchReason NVARCHAR(255) NULL,
        Notes NVARCHAR(MAX) NULL,
        Status NVARCHAR(50) NOT NULL DEFAULT 'Pending',
        FlaggedByUserID INT NULL,
        FlaggedDate DATETIME NOT NULL DEFAULT GETDATE(),
        ResolvedByUserID INT NULL,
        ResolvedDate DATETIME NULL
      );
    END
    ELSE
    BEGIN
      IF COL_LENGTH('dbo.DuplicateReviewQueue', 'Notes') IS NULL
        ALTER TABLE dbo.DuplicateReviewQueue ADD Notes NVARCHAR(MAX) NULL;
      IF COL_LENGTH('dbo.DuplicateReviewQueue', 'FlaggedByUserID') IS NULL
        ALTER TABLE dbo.DuplicateReviewQueue ADD FlaggedByUserID INT NULL;
      IF COL_LENGTH('dbo.DuplicateReviewQueue', 'FlaggedDate') IS NULL
        ALTER TABLE dbo.DuplicateReviewQueue ADD FlaggedDate DATETIME NOT NULL DEFAULT GETDATE();
      IF COL_LENGTH('dbo.DuplicateReviewQueue', 'ResolvedByUserID') IS NULL
        ALTER TABLE dbo.DuplicateReviewQueue ADD ResolvedByUserID INT NULL;
      IF COL_LENGTH('dbo.DuplicateReviewQueue', 'ResolvedDate') IS NULL
        ALTER TABLE dbo.DuplicateReviewQueue ADD ResolvedDate DATETIME NULL;
    END
  `);
}

async function getQueuePrimaryKeyColumn(pool) {
  const res = await pool.request().query(`
    SELECT TOP 1 COLUMN_NAME
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = 'dbo'
      AND TABLE_NAME = 'DuplicateReviewQueue'
      AND COLUMNPROPERTY(object_id(TABLE_SCHEMA + '.' + TABLE_NAME), COLUMN_NAME, 'IsIdentity') = 1
  `);
  return res.recordset?.[0]?.COLUMN_NAME || 'ReviewID';
}

async function getRecruitPhoneColumn(pool) {
  const res = await pool.request().query(`
    SELECT TOP 1 COLUMN_NAME
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = 'dbo'
      AND TABLE_NAME = 'Recruits'
      AND COLUMN_NAME IN ('Phone', 'ContactNumber')
    ORDER BY CASE WHEN COLUMN_NAME = 'Phone' THEN 1 ELSE 2 END
  `);
  return res.recordset?.[0]?.COLUMN_NAME || 'Phone';
}

module.exports = async function (context, req) {
  const sendJson = (status, payload) => {
    context.res = {
      status,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    };
  };

  try {
    const connStr = process.env.SqlConnectionString || process.env.DATABASE_URL;
    if (!connStr) {
      return sendJson(500, { message: 'Missing SqlConnectionString in environment settings.' });
    }

    const pool = await sql.connect(connStr);
    await ensureQueueSchema(pool);

    const activeUserId = safeParseInt(req.headers['x-user-id'] || req.query.userId);
    const pkCol = await getQueuePrimaryKeyColumn(pool);
    const phoneCol = await getRecruitPhoneColumn(pool);

    // =========================================================================
    // GET: List Queue Items OR Fetch Side-by-Side Comparison Details
    // =========================================================================
    if (req.method === 'GET') {
      const { action, reviewId } = req.query;

      // 1. Fetch full side-by-side details for a specific queue item
      if (action === 'details' && reviewId) {
        const parsedReviewId = safeParseInt(reviewId);
        const queueRes = await pool.request()
          .input('ReviewID', sql.Int, parsedReviewId)
          .query(`SELECT TOP 1 * FROM dbo.DuplicateReviewQueue WHERE [${pkCol}] = @ReviewID`);

        if (!queueRes.recordset || queueRes.recordset.length === 0) {
          return sendJson(404, { message: 'Duplicate review record not found.' });
        }

        const item = queueRes.recordset[0];

        const fetchCandidateFull = async (recruitId) => {
          if (!recruitId) return null;
          const candRes = await pool.request()
            .input('RecruitID', sql.Int, recruitId)
            .query(`SELECT TOP 1 * FROM dbo.Recruits WHERE RecruitID = @RecruitID`);

          if (!candRes.recordset || candRes.recordset.length === 0) return null;
          const rec = candRes.recordset[0];

          const appsRes = await pool.request()
            .input('RecruitID', sql.Int, recruitId)
            .query(`
              SELECT 
                a.ApplicationID,
                a.RoleID,
                ISNULL(a.LifecycleStage, 'Sourced') AS LifecycleStage,
                a.DateSourced,
                p.PositionTitle,
                c.ClientName,
                u.FullName AS RecruiterName
              FROM dbo.Applications a
              LEFT JOIN dbo.Roles ro ON a.RoleID = ro.RoleID
              LEFT JOIN dbo.Positions p ON ro.PositionID = p.PositionID
              LEFT JOIN dbo.Clients c ON ro.ClientID = c.ClientID
              LEFT JOIN dbo.Users u ON a.RecruiterUserID = u.UserID
              WHERE a.RecruitID = @RecruitID
              ORDER BY a.ApplicationID DESC
            `);

          return {
            ...rec,
            Phone: rec.Phone || rec.ContactNumber || '',
            FormattedID: `CID-${String(rec.RecruitID).padStart(5, '0')}`,
            Applications: appsRes.recordset || []
          };
        };

        const [candidateA, candidateB] = await Promise.all([
          fetchCandidateFull(item.CandidateID_A),
          fetchCandidateFull(item.CandidateID_B)
        ]);

        return sendJson(200, {
          reviewId: item[pkCol],
          matchReason: item.MatchReason || '',
          notes: item.Notes || '',
          status: item.Status || 'Pending',
          candidateA,
          candidateB
        });
      }

      // 2. List queue records filtered by Status
      const statusFilter = (req.query.status || 'Pending').trim();
      const request = pool.request();
      request.input('Status', sql.NVarChar(50), statusFilter);

      const listQuery = `
        SELECT 
          q.[${pkCol}] AS ReviewID,
          q.CandidateID_A,
          q.CandidateID_B,
          q.MatchReason,
          q.Notes,
          q.Status,
          q.FlaggedDate,
          a.FirstName AS FirstNameA,
          a.Surname AS SurnameA,
          b.FirstName AS FirstNameB,
          b.Surname AS SurnameB,
          u.FullName AS FlaggedByName
        FROM dbo.DuplicateReviewQueue q
        LEFT JOIN dbo.Recruits a ON q.CandidateID_A = a.RecruitID
        LEFT JOIN dbo.Recruits b ON q.CandidateID_B = b.RecruitID
        LEFT JOIN dbo.Users u ON q.FlaggedByUserID = u.UserID
        WHERE (@Status = 'All' OR ISNULL(q.Status, 'Pending') = @Status)
        ORDER BY q.FlaggedDate DESC, q.[${pkCol}] DESC;
      `;

      const listRes = await request.query(listQuery);
      const formatted = (listRes.recordset || []).map(row => ({
        reviewId: row.ReviewID,
        flaggedDate: row.FlaggedDate,
        status: row.Status || 'Pending',
        matchReason: row.MatchReason || (row.FlaggedByName ? `Flagged by ${row.FlaggedByName}` : 'Potential Duplicate'),
        notes: row.Notes || '',
        candidateA: row.CandidateID_A ? {
          recruitId: row.CandidateID_A,
          formattedId: `CID-${String(row.CandidateID_A).padStart(5, '0')}`,
          fullName: `${row.FirstNameA || ''} ${row.SurnameA || ''}`.trim() || 'Unknown Candidate'
        } : null,
        candidateB: row.CandidateID_B ? {
          recruitId: row.CandidateID_B,
          formattedId: `CID-${String(row.CandidateID_B).padStart(5, '0')}`,
          fullName: `${row.FirstNameB || ''} ${row.SurnameB || ''}`.trim() || 'Unknown Candidate'
        } : null
      }));

      return sendJson(200, formatted);
    }

    // =========================================================================
    // POST: Merge Candidates OR Dismiss Review
    // =========================================================================
    if (req.method === 'POST') {
      let body = req.body || {};
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch (e) {}
      }

      const { action } = body;
      const reviewId = safeParseInt(body.reviewId);

      if (!reviewId) {
        return sendJson(400, { message: 'reviewId is required.' });
      }

      // -----------------------------------------------------------------------
      // DISMISS ACTION
      // -----------------------------------------------------------------------
      if (action === 'dismiss') {
        await pool.request()
          .input('ReviewID', sql.Int, reviewId)
          .input('ResolvedByUserID', sql.Int, activeUserId)
          .query(`
            UPDATE dbo.DuplicateReviewQueue
            SET Status = 'Dismissed',
                ResolvedByUserID = @ResolvedByUserID,
                ResolvedDate = GETDATE()
            WHERE [${pkCol}] = @ReviewID;
          `);

        return sendJson(200, { message: 'Duplicate review item dismissed.' });
      }

      // -----------------------------------------------------------------------
      // MERGE ACTION
      // -----------------------------------------------------------------------
      if (action === 'merge') {
        const survivingId = safeParseInt(body.survivingRecruitId);
        const discardedId = safeParseInt(body.discardedRecruitId);

        if (!survivingId || !discardedId || survivingId === discardedId) {
          return sendJson(400, { message: 'Valid distinct surviving and discarded candidate IDs are required.' });
        }

        const transaction = new sql.Transaction(pool);
        await transaction.begin();

        try {
          // 1. Update surviving candidate with admin's chosen field values
          const updateReq = new sql.Request(transaction);
          await updateReq
            .input('SurvivingID', sql.Int, survivingId)
            .input('Email', sql.NVarChar(150), body.chosenEmail || null)
            .input('Phone', sql.NVarChar(50), body.chosenPhone || null)
            .input('IdType', sql.NVarChar(50), body.chosenIdType || null)
            .input('IdNumber', sql.NVarChar(100), body.chosenIdNumber || null)
            .query(`
              UPDATE dbo.Recruits
              SET Email = COALESCE(@Email, Email),
                  [${phoneCol}] = COALESCE(@Phone, [${phoneCol}]),
                  IdType = COALESCE(@IdType, IdType),
                  IdNumber = COALESCE(@IdNumber, IdNumber)
              WHERE RecruitID = @SurvivingID;
            `);

          // 2. Re-parent all Applications from discardedId to survivingId
          const dedupeAppsReq = new sql.Request(transaction);
          await dedupeAppsReq
            .input('SurvivingID', sql.Int, survivingId)
            .input('DiscardedID', sql.Int, discardedId)
            .query(`
              DELETE dApp
              FROM dbo.Applications dApp
              INNER JOIN dbo.Applications sApp
                ON dApp.RoleID = sApp.RoleID
              WHERE dApp.RecruitID = @DiscardedID
                AND sApp.RecruitID = @SurvivingID
                AND dApp.RoleID IS NOT NULL;
            `);

          const moveAppsReq = new sql.Request(transaction);
          await moveAppsReq
            .input('SurvivingID', sql.Int, survivingId)
            .input('DiscardedID', sql.Int, discardedId)
            .query(`
              UPDATE dbo.Applications
              SET RecruitID = @SurvivingID
              WHERE RecruitID = @DiscardedID;
            `);

          // 3. Re-point any other open queue items referencing discardedId to survivingId
          const updateQueueRefsReq = new sql.Request(transaction);
          await updateQueueRefsReq
            .input('SurvivingID', sql.Int, survivingId)
            .input('DiscardedID', sql.Int, discardedId)
            .input('CurrentReviewID', sql.Int, reviewId)
            .query(`
              UPDATE dbo.DuplicateReviewQueue
              SET CandidateID_A = @SurvivingID
              WHERE CandidateID_A = @DiscardedID AND [${pkCol}] != @CurrentReviewID AND Status = 'Pending';

              UPDATE dbo.DuplicateReviewQueue
              SET CandidateID_B = @SurvivingID
              WHERE CandidateID_B = @DiscardedID AND [${pkCol}] != @CurrentReviewID AND Status = 'Pending';
            `);

          // 4. Mark current review record as Merged
          const resolveQueueReq = new sql.Request(transaction);
          await resolveQueueReq
            .input('ReviewID', sql.Int, reviewId)
            .input('ResolvedByUserID', sql.Int, activeUserId)
            .query(`
              UPDATE dbo.DuplicateReviewQueue
              SET Status = 'Merged',
                  ResolvedByUserID = @ResolvedByUserID,
                  ResolvedDate = GETDATE()
              WHERE [${pkCol}] = @ReviewID;
            `);

          // 5. Remove the discarded duplicate Recruit record
          const deleteDupReq = new sql.Request(transaction);
          await deleteDupReq
            .input('DiscardedID', sql.Int, discardedId)
            .query(`DELETE FROM dbo.Recruits WHERE RecruitID = @DiscardedID;`);

          await transaction.commit();
          return sendJson(200, {
            message: `Candidates successfully merged into CID-${String(survivingId).padStart(5, '0')}.`,
            survivingRecruitId: survivingId
          });
        } catch (txErr) {
          if (transaction._aborted !== true) {
            try { await transaction.rollback(); } catch (_) {}
          }
          context.log.error('Merge transaction failed:', txErr.message);
          return sendJson(500, { message: `Merge failed: ${txErr.message}`, error: txErr.message });
        }
      }

      return sendJson(400, { message: `Unsupported action: ${action}` });
    }

    return sendJson(405, { message: 'Method not allowed' });
  } catch (err) {
    context.log.error('Duplicate Reviews API error:', err);
    return sendJson(500, { message: err.message || 'Server error', error: err.message });
  }
};