let activeReviewData = null;

function getStoredUserId() {
  const storedUser = JSON.parse(localStorage.getItem('user') || sessionStorage.getItem('user') || '{}');
  return storedUser.userId || storedUser.UserID || storedUser.id || localStorage.getItem('userId') || sessionStorage.getItem('userId') || '';
}

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatDisplayDate(dateVal) {
  if (!dateVal) return 'N/A';
  const d = new Date(dateVal);
  if (isNaN(d.getTime())) return 'N/A';
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

document.addEventListener('DOMContentLoaded', () => {
  const userId = getStoredUserId();
  if (!userId) {
    window.location.href = 'index.html';
    return;
  }
  loadDuplicateQueue();
});

async function loadDuplicateQueue() {
  const tbody = document.getElementById('duplicateQueueBody');
  const statusFilter = document.getElementById('statusFilterSelect')?.value || 'Pending';
  const titleEl = document.getElementById('queueCardTitle');

  if (titleEl) {
    titleEl.textContent = statusFilter === 'All' ? 'All Duplicate Reviews' : `${statusFilter} Reviews`;
  }

  closeMergePanel();
  tbody.innerHTML = '<tr><td colspan="5" style="text-align: center; color: #64748b;">Loading duplicate review queue...</td></tr>';

  try {
    const res = await fetch(`/api/duplicate-reviews?status=${encodeURIComponent(statusFilter)}`, {
      headers: { 'x-user-id': getStoredUserId() }
    });

    if (res.status === 401 || res.status === 403) {
      window.location.href = 'index.html';
      return;
    }

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.message || `Server error (${res.status})`);
    }

    const items = await res.json();

    if (!Array.isArray(items) || items.length === 0) {
      tbody.innerHTML = `<tr><td colspan="5" style="text-align: center; color: #64748b; padding: 24px;">No ${statusFilter.toLowerCase()} duplicate reviews found.</td></tr>`;
      return;
    }

    tbody.innerHTML = items.map(item => {
      const candALabel = item.candidateA
        ? `${escapeHtml(item.candidateA.fullName)} (${escapeHtml(item.candidateA.formattedId)})`
        : '<span style="color:#94a3b8;">Record Removed</span>';

      const candBLabel = item.candidateB
        ? `${escapeHtml(item.candidateB.fullName)} (${escapeHtml(item.candidateB.formattedId)})`
        : '<span style="color:#94a3b8; font-style:italic;">Manual Flag (Single Record)</span>';

      let actionsHtml = '';
      if (item.status === 'Pending') {
        if (item.candidateA && item.candidateB) {
          actionsHtml = `
            <div class="action-links">
              <button type="button" class="link-btn link-merge" onclick="openMergeReview(${item.reviewId}, this)">Review &amp; Merge</button>
              <button type="button" class="link-btn link-dismiss" onclick="dismissReviewItem(${item.reviewId})">Dismiss</button>
            </div>
          `;
        } else {
          actionsHtml = `
            <div class="action-links">
              <a href="add-recruit.html?id=${item.candidateA?.recruitId || ''}" class="link-btn link-merge" style="text-decoration:none;">Inspect Record</a>
              <button type="button" class="link-btn link-dismiss" onclick="dismissReviewItem(${item.reviewId})">Dismiss</button>
            </div>
          `;
        }
      } else {
        const badgeClass = item.status === 'Merged' ? 'status-merged' : 'status-dismissed';
        actionsHtml = `<span class="status-pill ${badgeClass}">${escapeHtml(item.status)}</span>`;
      }

      return `
        <tr data-review-id="${item.reviewId}">
          <td>${formatDisplayDate(item.flaggedDate)}</td>
          <td style="font-weight: 500;">${candALabel}</td>
          <td style="font-weight: 500;">${candBLabel}</td>
          <td><span class="reason-pill">${escapeHtml(item.matchReason)}</span></td>
          <td>${actionsHtml}</td>
        </tr>
      `;
    }).join('');
  } catch (err) {
    console.error('Error loading duplicate queue:', err);
    tbody.innerHTML = `<tr><td colspan="5" style="text-align: center; color: #dc2626;">Error: ${escapeHtml(err.message)}</td></tr>`;
  }
}

async function openMergeReview(reviewId, btnEl) {
  document.querySelectorAll('#duplicateQueueBody tr').forEach(tr => tr.classList.remove('active-review-row'));
  if (btnEl) {
    btnEl.closest('tr')?.classList.add('active-review-row');
  }

  const panel = document.getElementById('mergeComparisonPanel');
  const tbody = document.getElementById('mergeComparisonBody');
  panel.style.display = 'block';
  tbody.innerHTML = '<tr><td colspan="3" style="text-align: center; color: #64748b;">Loading candidate comparison...</td></tr>';

  try {
    const res = await fetch(`/api/duplicate-reviews?action=details&reviewId=${reviewId}`, {
      headers: { 'x-user-id': getStoredUserId() }
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.message || 'Failed to load candidate details.');
    }

    const data = await res.json();
    if (!data.candidateA || !data.candidateB) {
      alert('One of the candidate records no longer exists in the database.');
      closeMergePanel();
      return;
    }

    activeReviewData = data;
    renderMergeComparison(data);
    panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (err) {
    console.error('Error loading merge details:', err);
    alert(`Error: ${err.message}`);
    closeMergePanel();
  }
}

function renderMergeComparison(data) {
  const { candidateA: a, candidateB: b, matchReason } = data;

  const heading = document.getElementById('mergePanelHeading');
  const reasonTag = document.getElementById('mergeReasonTag');
  const colHeaderA = document.getElementById('colHeaderA');
  const colHeaderB = document.getElementById('colHeaderB');

  heading.textContent = `Merge Candidates — ${a.FirstName} ${a.Surname} (${a.FormattedID}) vs ${b.FirstName} ${b.Surname} (${b.FormattedID})`;
  reasonTag.textContent = matchReason ? `Reason: ${matchReason}` : '';
  colHeaderA.textContent = a.FormattedID;
  colHeaderB.textContent = b.FormattedID;

  document.getElementById('radioSurviveA').checked = true;
  document.getElementById('radioSurviveB').checked = false;
  onSurvivingRecordChange();

  const emailA = (a.Email || '').trim();
  const emailB = (b.Email || '').trim();
  const emailsMatch = emailA && emailB && emailA.toLowerCase() === emailB.toLowerCase();

  const phoneA = (a.Phone || '').trim();
  const phoneB = (b.Phone || '').trim();
  const phonesMatch = phoneA && phoneB && phoneA.replace(/\D/g, '') === phoneB.replace(/\D/g, '');

  const idA = (a.IdNumber || '').trim();
  const idB = (b.IdNumber || '').trim();
  const idsMatch = idA && idB && idA.replace(/[^a-zA-Z0-9]/g, '').toUpperCase() === idB.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();

  const renderAppsList = (apps) => {
    if (!Array.isArray(apps) || apps.length === 0) {
      return '<span style="color:#94a3b8; font-style:italic;">No active role applications</span>';
    }
    return `<ul class="app-list">${apps.map(app => {
      const roleTitle = app.PositionTitle
        ? `${escapeHtml(app.PositionTitle)} @ ${escapeHtml(app.ClientName || 'Client')}`
        : 'General Talent Pool';
      return `<li>${roleTitle}<span class="app-stage-tag">${escapeHtml(app.LifecycleStage)}</span></li>`;
    }).join('')}</ul>`;
  };

  const emailRowHtml = emailsMatch
    ? `<td colspan="2"><span class="matched-highlight">${escapeHtml(emailA)} &mdash; matches on both records</span><input type="hidden" id="matchedEmailVal" value="${escapeHtml(emailA)}"></td>`
    : `
      <td>
        <label class="radio-choice">
          <input type="radio" name="choiceEmail" value="${escapeHtml(emailA)}" ${emailA ? 'checked' : ''}>
          <span>${emailA ? escapeHtml(emailA) : '<em style="color:#94a3b8;">None</em>'}</span>
        </label>
      </td>
      <td>
        <label class="radio-choice">
          <input type="radio" name="choiceEmail" value="${escapeHtml(emailB)}" ${!emailA && emailB ? 'checked' : ''}>
          <span>${emailB ? escapeHtml(emailB) : '<em style="color:#94a3b8;">None</em>'}</span>
        </label>
      </td>
    `;

  const phoneRowHtml = phonesMatch
    ? `<td colspan="2"><span class="matched-highlight">${escapeHtml(phoneA)} &mdash; matches on both records</span><input type="hidden" id="matchedPhoneVal" value="${escapeHtml(phoneA)}"></td>`
    : `
      <td>
        <label class="radio-choice">
          <input type="radio" name="choicePhone" value="${escapeHtml(phoneA)}" ${phoneA ? 'checked' : ''}>
          <span>${phoneA ? escapeHtml(phoneA) : '<em style="color:#94a3b8;">None</em>'}</span>
        </label>
      </td>
      <td>
        <label class="radio-choice">
          <input type="radio" name="choicePhone" value="${escapeHtml(phoneB)}" ${!phoneA && phoneB ? 'checked' : ''}>
          <span>${phoneB ? escapeHtml(phoneB) : '<em style="color:#94a3b8;">None</em>'}</span>
        </label>
      </td>
    `;

  const idRowHtml = idsMatch
    ? `<td colspan="2"><span class="matched-highlight">${escapeHtml(idA)} &mdash; matches on both records</span><input type="hidden" id="matchedIdVal" value="${escapeHtml(idA)}"></td>`
    : `
      <td>
        <label class="radio-choice">
          <input type="radio" name="choiceId" value="${escapeHtml(idA)}" data-idtype="${escapeHtml(a.IdType || '')}" ${idA ? 'checked' : ''}>
          <span>${idA ? `${escapeHtml(idA)} (${escapeHtml(a.IdType || 'ID')})` : '<em style="color:#94a3b8;">None</em>'}</span>
        </label>
      </td>
      <td>
        <label class="radio-choice">
          <input type="radio" name="choiceId" value="${escapeHtml(idB)}" data-idtype="${escapeHtml(b.IdType || '')}" ${!idA && idB ? 'checked' : ''}>
          <span>${idB ? `${escapeHtml(idB)} (${escapeHtml(b.IdType || 'ID')})` : '<em style="color:#94a3b8;">None</em>'}</span>
        </label>
      </td>
    `;

  const tbody = document.getElementById('mergeComparisonBody');
  tbody.innerHTML = `
    <tr>
      <td class="field-label">Full Name</td>
      <td>${escapeHtml(a.FirstName)} ${escapeHtml(a.Surname)} <span style="color:#64748b; font-size:0.78rem;">(${escapeHtml(a.CurrentRole || 'No Role')})</span></td>
      <td>${escapeHtml(b.FirstName)} ${escapeHtml(b.Surname)} <span style="color:#64748b; font-size:0.78rem;">(${escapeHtml(b.CurrentRole || 'No Role')})</span></td>
    </tr>
    <tr>
      <td class="field-label">Email</td>
      ${emailRowHtml}
    </tr>
    <tr>
      <td class="field-label">Contact Number</td>
      ${phoneRowHtml}
    </tr>
    <tr>
      <td class="field-label">Identification No.</td>
      ${idRowHtml}
    </tr>
    <tr>
      <td class="field-label">Applications</td>
      <td>${renderAppsList(a.Applications)}</td>
      <td>${renderAppsList(b.Applications)}</td>
    </tr>
  `;
}

function onSurvivingRecordChange() {
  if (!activeReviewData) return;
  const keepA = document.getElementById('radioSurviveA').checked;
  const surviving = keepA ? activeReviewData.candidateA : activeReviewData.candidateB;
  const btn = document.getElementById('btnConfirmMerge');
  if (btn && surviving) {
    btn.textContent = `Merge into ${surviving.FormattedID}`;
  }
}

function closeMergePanel() {
  activeReviewData = null;
  const panel = document.getElementById('mergeComparisonPanel');
  if (panel) panel.style.display = 'none';
  document.querySelectorAll('#duplicateQueueBody tr').forEach(tr => tr.classList.remove('active-review-row'));
}

async function executeCandidateMerge() {
  if (!activeReviewData) return;

  const keepA = document.getElementById('radioSurviveA').checked;
  const surviving = keepA ? activeReviewData.candidateA : activeReviewData.candidateB;
  const discarded = keepA ? activeReviewData.candidateB : activeReviewData.candidateA;

  const chosenEmail = document.getElementById('matchedEmailVal')?.value
    ?? document.querySelector('input[name="choiceEmail"]:checked')?.value
    ?? surviving.Email;

  const chosenPhone = document.getElementById('matchedPhoneVal')?.value
    ?? document.querySelector('input[name="choicePhone"]:checked')?.value
    ?? surviving.Phone;

  const selectedIdRadio = document.querySelector('input[name="choiceId"]:checked');
  const chosenIdNumber = document.getElementById('matchedIdVal')?.value
    ?? selectedIdRadio?.value
    ?? surviving.IdNumber;

  const chosenIdType = selectedIdRadio?.dataset?.idtype || surviving.IdType || discarded.IdType || null;

  const confirmed = confirm(
    `Confirm merge of ${discarded.FormattedID} (${discarded.FirstName} ${discarded.Surname}) into surviving record ${surviving.FormattedID} (${surviving.FirstName} ${surviving.Surname})?\n\nAll role applications and pipeline history will carry over to ${surviving.FormattedID}.`
  );
  if (!confirmed) return;

  const btn = document.getElementById('btnConfirmMerge');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Merging Records...';
  }

  try {
    const res = await fetch('/api/duplicate-reviews', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-user-id': getStoredUserId()
      },
      body: JSON.stringify({
        action: 'merge',
        reviewId: activeReviewData.reviewId,
        survivingRecruitId: surviving.RecruitID,
        discardedRecruitId: discarded.RecruitID,
        chosenEmail,
        chosenPhone,
        chosenIdNumber,
        chosenIdType
      })
    });

    const result = await res.json();
    if (!res.ok) {
      throw new Error(result.message || result.error || 'Merge failed.');
    }

    alert(result.message || `Successfully merged into ${surviving.FormattedID}.`);
    await loadDuplicateQueue();
  } catch (err) {
    console.error('Merge error:', err);
    alert(`Error merging candidates: ${err.message}`);
  } finally {
    if (btn) {
      btn.disabled = false;
      onSurvivingRecordChange();
    }
  }
}

async function dismissReviewItem(reviewId) {
  if (!confirm('Dismiss this duplicate alert? Both candidate records will remain separate.')) return;

  try {
    const res = await fetch('/api/duplicate-reviews', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-user-id': getStoredUserId()
      },
      body: JSON.stringify({
        action: 'dismiss',
        reviewId
      })
    });

    const result = await res.json();
    if (!res.ok) {
      throw new Error(result.message || 'Failed to dismiss review item.');
    }

    await loadDuplicateQueue();
  } catch (err) {
    console.error('Dismiss error:', err);
    alert(`Error: ${err.message}`);
  }
}

function dismissActiveReview() {
  if (!activeReviewData) return;
  dismissReviewItem(activeReviewData.reviewId);
}