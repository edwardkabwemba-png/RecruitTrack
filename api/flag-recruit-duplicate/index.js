const sql = require('mssql');

const safeParseInt = (val) => {
  if (val === null || val === undefined || val === '') return null;
  const parsed = parseInt(val, 10);
  return isNaN(parsed) ? null : parsed;
};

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
      return sendJson(500, { error: 'Missing SqlConnectionString in environment settings.' });
    }

    let body = req.body || {};
    if (typeof body === 'string') {
      try { body = JSON.parse(body); } catch (e) {}
    }

    const recruitId = safeParseInt(body.recruitId || req.query.recruitId);
    const rawDupId = safeParseInt(body.duplicateRecruitId || body.pairedRecruitId);
    const duplicateRecruitId = rawDupId && rawDupId > 0 ? rawDupId : null;
    const notes = (body.notes || '').trim();
    const flaggedByUserId = safeParseInt(req.headers['x-user-id'] || body.userId);

    if (!recruitId) {
      return sendJson(400, { error: 'Valid recruitId is required to flag a duplicate.' });
    }

    const pool = await sql.connect(connStr);

    // Ensure CandidateB_ID allows NULL for single-record manual flags
    await pool.request().query(`
      IF EXISTS (
        SELECT 1
        FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = 'dbo'
          AND TABLE_NAME = 'DuplicateReviewQueue'
          AND COLUMN_NAME = 'CandidateB_ID'
          AND IS_NULLABLE = 'NO'
      )
      BEGIN
        ALTER TABLE dbo.DuplicateReviewQueue ALTER COLUMN CandidateB_ID INT NULL;
      END
    `);

    // Look up recruiter name for a descriptive MatchReason
    let recruiterLabel = 'Recruiter';
    if (flaggedByUserId) {
      const userRes = await pool.request()
        .input('UserID', sql.Int, flaggedByUserId)
        .query('SELECT TOP 1 FullName FROM dbo.Users WHERE UserID = @UserID');
      if (userRes.recordset && userRes.recordset.length > 0 && userRes.recordset[0].FullName) {
        recruiterLabel = userRes.recordset[0].FullName;
      }
    }

    const matchReason = notes
      ? `Flagged by ${recruiterLabel}: ${notes.substring(0, 180)}`
      : `Manually flagged by ${recruiterLabel}`;

    // Avoid duplicate open pending entries for the exact same candidate/pair
    const existingCheck = await pool.request()
      .input('CandidateA_ID', sql.Int, recruitId)
      .input('CandidateB_ID', sql.Int, duplicateRecruitId)
      .query(`
        SELECT TOP 1 ReviewID
        FROM dbo.DuplicateReviewQueue
        WHERE ISNULL(Status, 'Pending') = 'Pending'
          AND (
            (@CandidateB_ID IS NULL AND CandidateA_ID = @CandidateA_ID AND CandidateB_ID IS NULL)
            OR (@CandidateB_ID IS NOT NULL AND (
              (CandidateA_ID = @CandidateA_ID AND CandidateB_ID = @CandidateB_ID)
              OR (CandidateA_ID = @CandidateB_ID AND CandidateB_ID = @CandidateA_ID)
            ))
          )
      `);

    if (existingCheck.recordset && existingCheck.recordset.length > 0) {
      return sendJson(200, {
        message: 'This candidate is already in the Pending Duplicate Review queue.',
        reviewId: existingCheck.recordset[0].ReviewID
      });
    }

    const insertRes = await pool.request()
      .input('CandidateA_ID', sql.Int, recruitId)
      .input('CandidateB_ID', sql.Int, duplicateRecruitId)
      .input('MatchReason', sql.NVarChar(255), matchReason)
      .input('FlaggedByUserID', sql.Int, flaggedByUserId)
      .input('Notes', sql.NVarChar(sql.MAX), notes || null)
      .query(`
        INSERT INTO dbo.DuplicateReviewQueue (
          CandidateA_ID,
          CandidateB_ID,
          MatchReason,
          FlaggedByUserID,
          FlaggedDate,
          Status,
          Notes
        )
        OUTPUT INSERTED.ReviewID
        VALUES (
          @CandidateA_ID,
          @CandidateB_ID,
          @MatchReason,
          @FlaggedByUserID,
          GETDATE(),
          'Pending',
          @Notes
        );
      `);

    return sendJson(201, {
      message: 'Candidate flagged for Admin Duplicate Review.',
      reviewId: insertRes.recordset?.[0]?.ReviewID
    });
  } catch (err) {
    context.log.error('Error in flag-recruit-duplicate:', err.message);
    return sendJson(500, { error: err.message });
  }
};