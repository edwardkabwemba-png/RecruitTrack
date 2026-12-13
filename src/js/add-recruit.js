let uploadedDocumentUrl = null;
let editingRecruitId = null;
let currentExistingRecruitId = null;

const pendingFiles = {
  CV: [],
  ID_Visa: [],
  PaySlips: [],
  Certifications: [],
  Degrees: []
};

const STAGES = [
  'Sourced',
  'In Discussion',
  'Screened',
  'CV Prepared',
  'Interviewed',
  'Offer Sent',
  'Hired'
];

let currentStageIndex = 0;
let isCandidateFailed = false;
let failedAtStageIndex = null;
let existingDocStatuses = {};

const COUNTRY_CURRENCY_MAP = {
  'South Africa': 'ZAR',
  'India': 'INR',
  'Zimbabwe': 'USD'
};

const STAGE_VERB_MAP = {
  'Sourced': 'Sourced',
  'In Discussion': 'Discussion',
  'Screened': 'Screening',
  'CV Prepared': 'CV Preparation',
  'Interviewed': 'Interview',
  'Offer Sent': 'Offer',
  'Hired': 'Hired'
};

let exchangeRates = {
  'ZAR_ZAR': 1.00,
  'ZAR': 1.00
};

function getStoredUserId() {
  const storedUser = JSON.parse(localStorage.getItem("user") || sessionStorage.getItem("user") || "{}");
  return storedUser.userId || storedUser.UserID || storedUser.id || localStorage.getItem('userId') || sessionStorage.getItem('userId') || window.currentUserId || '';
}

function getElem(id) {
  return document.getElementById(id);
}

function getAdvanceBtn() {
  return document.getElementById('btnAdvanceStage') || document.querySelector('.btn-advance-stage');
}

function getNotSuccessfulBtn() {
  return document.getElementById('btnNotSuccessful');
}

function defaultActiveRecruiter() {
  const recruiterSelect = getElem('recruiterSelect');
  const currentUserId = getStoredUserId();
  if (recruiterSelect && currentUserId && !editingRecruitId) {
    recruiterSelect.value = currentUserId;
  }
}

// Extract 3-letter ISO code cleanly (e.g., "INR (₹)" -> "INR")
function getCleanCurrencyCode(currencyStr) {
  if (!currencyStr) return 'ZAR';
  return String(currencyStr).split('(')[0].trim().toUpperCase() || 'ZAR';
}

// Safely match currency dropdown option even if option value includes symbol like "INR (₹)"
function setCurrencySelectValue(id, currencyCode) {
  const el = getElem(id);
  if (!el || !currencyCode) return;
  const target = getCleanCurrencyCode(currencyCode);

  for (const opt of el.options) {
    if (getCleanCurrencyCode(opt.value) === target) {
      el.value = opt.value;
      return;
    }
  }
  el.value = target;
}

document.addEventListener('DOMContentLoaded', async () => {
  const currentUserId = getStoredUserId();
  if (!currentUserId) {
    window.location.href = "index.html";
    return;
  }

  const urlParams = new URLSearchParams(window.location.search);
  editingRecruitId = urlParams.get('id');

  const dateSourcedInput = getElem('dateSourced');
  if (dateSourcedInput && !dateSourcedInput.value) {
    dateSourcedInput.value = new Date().toISOString().split('T')[0];
  }

  await loadDropdownData();

  if (editingRecruitId) {
    document.title = "Edit Recruit";
    const headerTitle = document.querySelector('h2') || document.querySelector('.page-subtitle');
    if (headerTitle) headerTitle.textContent = "Edit recruit details and pipeline progress";
    const submitBtn = document.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.textContent = "Update Candidate";
    await loadExistingCandidateData(editingRecruitId);
  } else {
    defaultActiveRecruiter();
    handleCountryChange();
  }

  const form = document.getElementById('addRecruitForm') || document.getElementById('recruitForm');
  if (form) {
    form.addEventListener('submit', handleCandidateSubmit);
  }

  const firstNameInput = getElem('firstName');
  const surnameInput = getElem('surname');
  const displayTitle = getElem('displayCandidateName');

  function updateDisplayName() {
    const fn = firstNameInput?.value.trim() || '';
    const sn = surnameInput?.value.trim() || '';
    if (displayTitle) {
      displayTitle.textContent = (fn || sn) ? `${fn} ${sn}`.trim() : 'New Candidate';
    }
  }

  firstNameInput?.addEventListener('input', updateDisplayName);
  surnameInput?.addEventListener('input', updateDisplayName);

  // Live currency & rate conversion event listeners
  getElem('currentRateInput')?.addEventListener('input', calculateRateConversions);
  getElem('currentRate')?.addEventListener('input', calculateRateConversions);
  getElem('expectedRateInput')?.addEventListener('input', calculateRateConversions);
  getElem('expectedRate')?.addEventListener('input', calculateRateConversions);
  getElem('currentCurrencySelect')?.addEventListener('change', calculateRateConversions);
  getElem('expectedCurrencySelect')?.addEventListener('change', calculateRateConversions);
  getElem('countrySelect')?.addEventListener('change', handleCountryChange);

  // Real-time Duplicate Detection Event Listeners
  setupDuplicateDetectionListeners();

  setupCurrentRoleAutoFill();
  setupSkillTagDropdown('skillSelect', 'skillsContainer');
  setupTagDropdown('certSelect', 'certsContainer');

  bindFileInput('fileCv', 'badgeCv', 'CV');
  bindFileInput('fileId', 'badgeId', 'ID_Visa');
  bindFileInput('filePayslips', 'badgePayslips', 'PaySlips');
  bindFileInput('fileCerts', 'badgeCerts', 'Certifications');
  bindFileInput('fileDegree', 'badgeDegree', 'Degrees');

  document.querySelectorAll('.stage-node').forEach((node, index) => {
    node.style.cursor = 'pointer';
    node.addEventListener('click', () => {
      currentStageIndex = index;
      updateStageUI();
    });
  });

  const advanceBtn = getAdvanceBtn();
  if (advanceBtn) {
    advanceBtn.addEventListener('click', advanceStage);
  }

  calculateRateConversions();
  updateStageUI();
});

// =========================================================================
// DUPLICATE CANDIDATE CHECKING LOGIC (TIER 1, TIER 2, TIER 3 & MANUAL FLAG)
// =========================================================================
function setupDuplicateDetectionListeners() {
  const emailInput = getElem('email');
  const phoneInput = getElem('phone');
  const firstNameInput = getElem('firstName');
  const surnameInput = getElem('surname');
  const idNumberInput = getElem('idNumber');

  let checkDebounce;
  const triggerCheck = () => {
    clearTimeout(checkDebounce);
    checkDebounce = setTimeout(checkRecruitDuplicate, 400);
  };

  emailInput?.addEventListener('input', triggerCheck);
  phoneInput?.addEventListener('input', triggerCheck);
  firstNameInput?.addEventListener('input', triggerCheck);
  surnameInput?.addEventListener('input', triggerCheck);
  idNumberInput?.addEventListener('change', triggerCheck);
}

async function checkRecruitDuplicate() {
  const email = getElem('email')?.value?.trim() || '';
  const phone = getElem('phone')?.value?.trim() || '';
  const firstName = getElem('firstName')?.value?.trim() || '';
  const surname = getElem('surname')?.value?.trim() || '';
  const idType = getElem('idType')?.value || '';
  const idNumber = getElem('idNumber')?.value?.trim() || '';

  if (!email && !phone && (!firstName || !surname)) {
    hideRecruitBanners();
    return;
  }

  try {
    const res = await fetch('/api/check-recruit-duplicate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-user-id': getStoredUserId()
      },
      body: JSON.stringify({
        email,
        phone,
        firstName,
        surname,
        idType,
        idNumber,
        recruitId: editingRecruitId || 0
      })
    });

    if (!res.ok) return;
    const data = await res.json();

    hideRecruitBanners();

    // TIER 1: High Confidence Match (Amber Blocking Banner)
    if (data.matchType === 'HIGH_CONFIDENCE' && data.candidate) {
      const cand = data.candidate;
      currentExistingRecruitId = cand.recruitId;

      const dupReason = getElem('dupMatchReason');
      const dupName = getElem('dupCandidateName');
      const dupRecruiter = getElem('dupRecruiter');
      const dupDate = getElem('dupDate');
      const dupRole = getElem('dupRole');

      if (dupReason) dupReason.textContent = `(${data.matchReason}) —`;
      if (dupName) dupName.textContent = `${cand.fullName}, ${cand.formattedId}`;
      if (dupRecruiter) dupRecruiter.textContent = cand.lastRecruiter;
      if (dupDate) dupDate.textContent = cand.lastDate;
      if (dupRole) dupRole.textContent = cand.lastRole;

      const btnView = getElem('btnViewExistingRecruit');
      if (btnView) {
        btnView.onclick = () => {
          window.open(`add-recruit.html?id=${cand.recruitId}`, '_blank');
        };
      }

      const btnSubmit = getElem('btnSubmitToRoleInstead');
      if (btnSubmit) {
        btnSubmit.onclick = () => {
          const urlParams = new URLSearchParams(window.location.search);
          const roleId = urlParams.get('roleId') || getElem('roleSelect')?.value;
          if (roleId) {
            window.location.href = `add-recruit.html?id=${cand.recruitId}&assignRoleId=${roleId}`;
          } else {
            window.location.href = `add-recruit.html?id=${cand.recruitId}`;
          }
        };
      }

      const banner = getElem('recruitDuplicateBanner');
      if (banner) banner.style.display = 'flex';
    } 
    // TIER 2: Soft Warning Match (Blue Informational Banner)
    else if (data.matchType === 'SOFT_WARNING') {
      const hintText = getElem('softHintText');
      if (hintText) hintText.textContent = data.message;
      const hintBanner = getElem('recruitSoftHintBanner');
      if (hintBanner) hintBanner.style.display = 'block';
    }
  } catch (err) {
    console.error('Error checking candidate duplicates:', err);
  }
}

function hideRecruitBanners() {
  const banner = getElem('recruitDuplicateBanner');
  const hintBanner = getElem('recruitSoftHintBanner');
  if (banner) banner.style.display = 'none';
  if (hintBanner) hintBanner.style.display = 'none';
}

async function flagCandidateDuplicate() {
  const targetRecruitId = editingRecruitId || currentExistingRecruitId;

  if (!targetRecruitId) {
    alert("Please save the candidate record first before flagging duplicates.");
    return;
  }

  const notes = prompt("Please enter a brief note for the Admin explaining why this candidate is a duplicate:");
  if (notes === null) return;

  try {
    const res = await fetch('/api/flag-recruit-duplicate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-user-id': getStoredUserId()
      },
      body: JSON.stringify({ recruitId: targetRecruitId, notes })
    });

    const data = await res.json();
    if (res.ok) {
      alert("Candidate has been successfully flagged for Admin Duplicate Review.");
    } else {
      alert(data.error || "Failed to flag duplicate.");
    }
  } catch (err) {
    alert(`Error: ${err.message}`);
  }
}

function parseExchangeRates(ratesData) {
  if (!ratesData) return;

  const list = Array.isArray(ratesData) 
    ? ratesData 
    : Object.entries(ratesData).map(([k, v]) => ({ CurrencyPair: k, Rate: v }));

  list.forEach(item => {
    const pair = String(item.CurrencyPair || item.currencypair || item.Pair || item.pair || '').toUpperCase().trim();
    const rateVal = parseFloat(item.Rate || item.rate || item.ExchangeRate || item.exchangeRate);

    if (pair && !isNaN(rateVal) && rateVal > 0) {
      exchangeRates[pair] = rateVal;
      const baseCurr = pair.split('_')[0];
      if (baseCurr) exchangeRates[baseCurr] = rateVal;
    }
  });
}

async function fetchExchangeRates() {
  try {
    const res = await fetch('/api/recruits?action=exchangeRates', {
      headers: { 'x-user-id': getStoredUserId() }
    });
    if (res.ok) {
      const ratesData = await res.json();
      parseExchangeRates(ratesData);
    }
  } catch (e) {
    console.warn('Could not fetch exchange rates separately:', e);
  }
}

function convertToZar(amount, currency) {
  const numericAmount = parseFloat(amount);
  if (isNaN(numericAmount) || numericAmount <= 0) return 0;

  const cleanCurr = getCleanCurrencyCode(currency);
  if (cleanCurr === 'ZAR') return numericAmount;

  const pairKey = `${cleanCurr}_ZAR`;
  const rate = exchangeRates[pairKey] || exchangeRates[cleanCurr] || 1.0;

  return parseFloat((numericAmount * rate).toFixed(2));
}

function calculateRateConversions() {
  const currentCurrSel = getElem('currentCurrencySelect')?.value || 'ZAR';
  const currentVal = parseFloat(getElem('currentRateInput')?.value || getElem('currentRate')?.value) || 0;

  const expectedCurrSel = getElem('expectedCurrencySelect')?.value || 'ZAR';
  const expectedVal = parseFloat(getElem('expectedRateInput')?.value || getElem('expectedRate')?.value) || 0;

  const currentCurr = getCleanCurrencyCode(currentCurrSel);
  const expectedCurr = getCleanCurrencyCode(expectedCurrSel);

  const currentZar = convertToZar(currentVal, currentCurr);
  const expectedZar = convertToZar(expectedVal, expectedCurr);

  const currentRateMultiplier = exchangeRates[`${currentCurr}_ZAR`] || exchangeRates[currentCurr] || 1.0;
  const expectedRateMultiplier = exchangeRates[`${expectedCurr}_ZAR`] || exchangeRates[expectedCurr] || 1.0;

  const currentPreview = getElem('currentRateZarPreview');
  if (currentPreview) {
    if (currentVal > 0 && currentCurr !== 'ZAR') {
      currentPreview.textContent = `≈ R ${currentZar.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})} (Converted from ${currentCurr} @ ${currentRateMultiplier})`;
    } else {
      currentPreview.textContent = '';
    }
  }

  const expectedPreview = getElem('expectedRateZarPreview');
  if (expectedPreview) {
    if (expectedVal > 0 && expectedCurr !== 'ZAR') {
      expectedPreview.textContent = `≈ R ${expectedZar.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})} (Converted from ${expectedCurr} @ ${expectedRateMultiplier})`;
    } else {
      expectedPreview.textContent = '';
    }
  }
}

function advanceStage(e) {
  if (e) e.preventDefault();
  if (isCandidateFailed) {
    isCandidateFailed = false;
    failedAtStageIndex = null;
    updateStageUI();
    return;
  }

  if (currentStageIndex < STAGES.length - 1) {
    currentStageIndex++;
    updateStageUI();
  } else {
    alert('Candidate has reached the final stage (Hired)!');
  }
}

function toggleNotSuccessful() {
  isCandidateFailed = !isCandidateFailed;
  failedAtStageIndex = isCandidateFailed ? (currentStageIndex + 1) : null;
  updateStageUI();
}

function updateStageUI() {
  const stageNodes = document.querySelectorAll('.stage-node');
  const advanceBtn = getAdvanceBtn();
  const notSuccessfulBtn = getNotSuccessfulBtn();
  const progressInfo = getElem('pipelineProgressInfo');

  const activeStageName = STAGES[currentStageIndex];
  const stageVerb = STAGE_VERB_MAP[activeStageName] || activeStageName;
  const percentage = Math.round(((currentStageIndex + 1) / STAGES.length) * 100);

  stageNodes.forEach((node, index) => {
    node.classList.remove('completed', 'active', 'pending', 'failed');
    
    if (isCandidateFailed && index === currentStageIndex) {
      node.classList.add('failed');
    } else if (index < currentStageIndex) {
      node.classList.add('completed');
    } else if (index === currentStageIndex) {
      node.classList.add('active');
    } else {
      node.classList.add('pending');
    }
  });

  if (progressInfo) {
    if (isCandidateFailed) {
      progressInfo.textContent = `Candidate Marked Not Successful at ${activeStageName} (Stage ${currentStageIndex + 1} of 7)`;
      progressInfo.style.color = '#dc2626';
    } else {
      progressInfo.textContent = `${percentage}% through pipeline (${activeStageName} = stage ${currentStageIndex + 1} of 7)`;
      progressInfo.style.color = '#2b6cb0';
    }
  }

  if (notSuccessfulBtn) {
    if (isCandidateFailed) {
      notSuccessfulBtn.textContent = `Reactivate Candidate`;
      notSuccessfulBtn.classList.add('is-failed');
    } else {
      notSuccessfulBtn.textContent = `Mark Not Successful — ${stageVerb}`;
      notSuccessfulBtn.classList.remove('is-failed');
    }
  }

  if (advanceBtn) {
    if (isCandidateFailed) {
      advanceBtn.textContent = 'Candidate Failed';
      advanceBtn.disabled = true;
    } else if (currentStageIndex < STAGES.length - 1) {
      const nextStageName = STAGES[currentStageIndex + 1];
      advanceBtn.textContent = `Advance to ${nextStageName}`;
      advanceBtn.disabled = false;
    } else {
      advanceBtn.textContent = 'Candidate Hired';
      advanceBtn.disabled = true;
    }
  }
}

async function handleCountryChange() {
  const countrySelect = getElem('countrySelect');
  if (!countrySelect) return;

  const country = countrySelect.value || 'South Africa';

  if (!editingRecruitId) {
    const defaultCurrency = COUNTRY_CURRENCY_MAP[country] || 'ZAR';
    setCurrencySelectValue('currentCurrencySelect', defaultCurrency);
    setCurrencySelectValue('expectedCurrencySelect', defaultCurrency);
  }

  await loadLocationsForCountry(country);
  calculateRateConversions();
}

async function loadLocationsForCountry(countryName) {
  const locationSelect = getElem('locationSelect');
  if (!locationSelect) return;

  locationSelect.innerHTML = '<option value="">Loading locations...</option>';

  try {
    const res = await fetch(`/api/recruits?action=locations&country=${encodeURIComponent(countryName)}`, {
      headers: { 'x-user-id': getStoredUserId() }
    });
    if (!res.ok) throw new Error('Failed to fetch cities');
    const locations = await res.json();

    locationSelect.innerHTML = '<option value="">Select Location / City...</option>';
    if (Array.isArray(locations)) {
      locations.forEach(loc => {
        const opt = document.createElement('option');
        opt.value = loc.CityName;
        opt.textContent = loc.CityName;
        locationSelect.appendChild(opt);
      });
    }
  } catch (err) {
    console.error('Error loading locations:', err);
    locationSelect.innerHTML = '<option value="">Select Location / City...</option>';
  }
}

function bindFileInput(elementId, badgeId, category) {
  const el = getElem(elementId);
  const badge = getElem(badgeId);
  if (!el) return;

  el.addEventListener('change', (e) => {
    const files = Array.from(e.target.files);
    pendingFiles[category] = files;
    if (badge) {
      if (files.length > 0) {
        badge.className = 'status-badge badge-received';
        if (category === 'PaySlips') {
          badge.textContent = `${files.length} Received`;
        } else {
          badge.textContent = files.length === 1 ? 'Received' : `${files.length} Files Received`;
        }
      } else {
        badge.className = 'status-badge badge-pending';
        badge.textContent = 'Pending';
      }
    }
  });
}

function setupCurrentRoleAutoFill() {
  const currentRoleSelect = getElem('currentRoleSelect') || getElem('currentRole');
  const roleClassificationSelect = getElem('roleClassification');
  if (!currentRoleSelect || !roleClassificationSelect) return;

  currentRoleSelect.addEventListener('change', () => {
    const selectedOption = currentRoleSelect.options[currentRoleSelect.selectedIndex];
    const classification = selectedOption?.dataset?.classification || '';

    if (classification) {
      roleClassificationSelect.value = classification;
    } else if (!currentRoleSelect.value) {
      roleClassificationSelect.value = '';
    }
  });
}

async function loadExistingCandidateData(recruitId) {
  try {
    const res = await fetch(`/api/recruits?action=getOne&id=${recruitId}`, {
      headers: { 'x-user-id': getStoredUserId() }
    });
    if (res.status === 401 || res.status === 403) {
      localStorage.removeItem("user");
      sessionStorage.removeItem("user");
      window.location.href = "index.html";
      return;
    }
    if (!res.ok) return;
    const data = await res.json();
    if (!data || !data.RecruitID) return;

    existingDocStatuses = {
      docCvStatus: data.DocCvStatus || 'Pending',
      docIdStatus: data.DocIdStatus || 'Pending',
      docPaySlipsStatus: data.DocPaySlipsStatus || 0,
      docCertsStatus: data.DocCertsStatus || 'Pending',
      docDegreesStatus: data.DocDegreesStatus || 'Pending'
    };

    if (data.DocCvStatus === 'Uploaded') updateBadgeUI('badgeCv', 'Received');
    if (data.DocIdStatus === 'Uploaded') updateBadgeUI('badgeId', 'Received');
    if (data.DocPaySlipsStatus > 0) updateBadgeUI('badgePayslips', `${data.DocPaySlipsStatus} Received`);
    if (data.DocCertsStatus === 'Uploaded') updateBadgeUI('badgeCerts', 'Received');
    if (data.DocDegreesStatus === 'Uploaded') updateBadgeUI('badgeDegree', 'Received');

    setVal('firstName', data.FirstName);
    setVal('surname', data.Surname);
    setVal('email', data.Email);
    setVal('phone', data.Phone);

    const countryVal = data.CountryOfResidency || 'South Africa';
    setVal('countrySelect', countryVal);
    setVal('countryOfResidence', countryVal);

    await loadLocationsForCountry(countryVal);
    if (data.CurrentLocation) {
      setVal('locationSelect', data.CurrentLocation);
    }

    const currentRoleElem = getElem('currentRoleSelect') || getElem('currentRole');
    if (currentRoleElem) {
      currentRoleElem.value = data.CurrentRole || '';
      currentRoleElem.dispatchEvent(new Event('change'));
    }

    if (data.RoleClassification) {
      setVal('roleClassification', data.RoleClassification);
    }

    setVal('senioritySelect', data.SeniorityLevel);
    setVal('seniorityLevel', data.SeniorityLevel);
    setVal('totalExperience', data.TotalYearsExperience);
    setVal('totalYearsExperience', data.TotalYearsExperience);
    setVal('highestEducationLevel', data.HighestEducationLevel);
    setVal('idType', data.IdType);
    setVal('idNumber', data.IdNumber);
    setVal('noticePeriod', data.NoticePeriod);

    // Restore original entered currency and raw amount (DB retains ZAR in CurrentRate/ExpectedRate)
    const currentCurrencyVal = getCleanCurrencyCode(data.CurrentRateCurrency || data.CurrentCurrency || 'ZAR');
    const expectedCurrencyVal = getCleanCurrencyCode(data.ExpectedRateCurrency || data.ExpectedCurrency || 'ZAR');

    setCurrencySelectValue('currentCurrencySelect', currentCurrencyVal);
    setCurrencySelectValue('expectedCurrencySelect', expectedCurrencyVal);

    if (data.CurrentRateFrequency) {
      setVal('currentRateFrequency', data.CurrentRateFrequency);
      setVal('currentFrequencySelect', data.CurrentRateFrequency);
    }
    if (data.ExpectedRateFrequency) {
      setVal('expectedRateFrequency', data.ExpectedRateFrequency);
      setVal('expectedFrequencySelect', data.ExpectedRateFrequency);
    }

    const curRateVal = data.CurrentRateRaw !== null && data.CurrentRateRaw !== undefined ? data.CurrentRateRaw : (data.CurrentRateOriginal || data.CurrentRate);
    const expRateVal = data.ExpectedRateRaw !== null && data.ExpectedRateRaw !== undefined ? data.ExpectedRateRaw : (data.ExpectedRateOriginal || data.ExpectedRate);

    setVal('currentRateInput', curRateVal !== null && curRateVal !== undefined ? parseFloat(curRateVal) : '');
    setVal('currentRate', curRateVal !== null && curRateVal !== undefined ? parseFloat(curRateVal) : '');
    setVal('expectedRateInput', expRateVal !== null && expRateVal !== undefined ? parseFloat(expRateVal) : '');
    setVal('expectedRate', expRateVal !== null && expRateVal !== undefined ? parseFloat(expRateVal) : '');

    calculateRateConversions();

    const dateSourcedInput = getElem('dateSourced');
    if (dateSourcedInput && data.DateSourced) {
      dateSourcedInput.value = new Date(data.DateSourced).toISOString().split('T')[0];
    }

    setVal('recruiterSelect', data.RecruiterUserID);
    setVal('sourceSelect', data.SourceID);
    setVal('roleSelect', data.RoleID);
    setVal('otherSkills', data.OtherSkills);
    setVal('candidateComments', data.Comments);

    if (data.Skills) restoreTagBadges('skillsContainer', data.Skills, true);
    if (data.Certifications) restoreTagBadges('certsContainer', data.Certifications, false);

    const displayTitle = getElem('displayCandidateName');
    if (displayTitle && (data.FirstName || data.Surname)) {
      displayTitle.textContent = `${data.FirstName || ''} ${data.Surname || ''}`.trim();
    }

    isCandidateFailed = !!data.IsFailed;
    failedAtStageIndex = data.FailedAtStage || null;

    let stageName = data.Stage || data.LifecycleStage || 'Sourced';
    if (stageName.includes('Unsuccessful') || stageName.includes('Failed')) {
      stageName = stageName.split('—').pop()?.trim() || stageName.split('-').pop()?.trim() || 'Sourced';
    }

    const stageIndex = STAGES.indexOf(stageName);
    if (stageIndex !== -1) {
      currentStageIndex = stageIndex;
      updateStageUI();
    }
  } catch (err) {
    console.error("Error loading candidate data:", err);
  }
}

function updateBadgeUI(badgeId, text) {
  const badge = getElem(badgeId);
  if (badge) {
    badge.className = 'status-badge badge-received';
    badge.textContent = text;
  }
}

function setVal(id, value) {
  const el = getElem(id);
  if (el && value !== undefined && value !== null) {
    el.value = value;
  }
}

function restoreTagBadges(containerId, dataString, isFormatted) {
  const container = getElem(containerId);
  if (!container || !dataString) return;
  container.innerHTML = '';
  let items = [];
  try {
    items = JSON.parse(dataString);
  } catch (e) {
    items = dataString.split(',').map(s => s.trim());
  }

  if (Array.isArray(items)) {
    items.forEach(text => {
      if (!text) return;
      const tag = document.createElement('span');
      tag.className = 'tag-badge';
      if (isFormatted) {
        tag.dataset.formatted = text;
      } else {
        tag.dataset.text = text;
      }
      tag.innerHTML = `${text} <span class="remove-btn">&times;</span>`;
      tag.querySelector('.remove-btn').addEventListener('click', () => tag.remove());
      container.appendChild(tag);
    });
  }
}

async function loadDropdownData() {
  try {
    const res = await fetch('/api/recruits?action=dropdowns', {
      headers: { 'x-user-id': getStoredUserId() }
    });
    if (res.status === 401 || res.status === 403) {
      localStorage.removeItem("user");
      sessionStorage.removeItem("user");
      window.location.href = "index.html";
      return;
    }
    if (!res.ok) throw new Error(`Server error: ${res.status}`);
    const data = await res.json();

    if (data.exchangeRates) {
      parseExchangeRates(data.exchangeRates);
    } else {
      await fetchExchangeRates();
    }

    populateSelect('recruiterSelect', data.recruiters, 'UserID', 'FullName', 'Select Recruiter...');
    populateSelect('sourceSelect', data.sources, 'SourceID', 'SourceName', 'Select Source...');
    populateSelect('roleSelect', data.roles, 'RoleID', 'RoleTitle', 'Select a Role...');
    populateSelect('skillSelect', data.skills, 'SkillName', 'SkillName', 'Select Skill...');
    populateSelect('certSelect', data.certifications, 'CertName', 'CertName', 'Select Certification...');
    populatePositionSelect('currentRoleSelect', data.positions, 'Select Current Role...');

    if (!editingRecruitId) {
      defaultActiveRecruiter();
    }

    calculateRateConversions();
  } catch (err) {
    console.error('Error loading dropdowns:', err.message);
  }
}

function populateSelect(elementId, items, valueKey, textKey, defaultText) {
  const select = getElem(elementId);
  if (!select) return;
  select.innerHTML = `<option value="">${defaultText}</option>`;
  if (Array.isArray(items)) {
    items.forEach(item => {
      const opt = document.createElement('option');
      const val = item[valueKey] !== undefined ? item[valueKey] : item['SkillID'] || item['CertID'];
      const text = item[textKey] !== undefined ? item[textKey] : val;

      opt.value = val;
      opt.textContent = text;
      select.appendChild(opt);
    });
  }
}

function populatePositionSelect(elementId, items, defaultText) {
  const select = getElem(elementId) || getElem('currentRole');
  if (!select) return;
  select.innerHTML = `<option value="">${defaultText}</option>`;
  if (Array.isArray(items)) {
    items.forEach(item => {
      const title = item.PositionTitle || '';
      const classification = item.classification || item.Classification || '';
      if (!title) return;
      const opt = document.createElement('option');
      opt.value = title;
      opt.textContent = title;
      if (classification) {
        opt.dataset.classification = classification;
      }
      select.appendChild(opt);
    });
  }
}

function setupSkillTagDropdown(selectId, containerId) {
  const selectEl = getElem(selectId);
  const containerEl = getElem(containerId);
  if (!selectEl || !containerEl) return;

  selectEl.addEventListener('change', () => {
    const selectedValue = selectEl.value;
    const selectedText = selectEl.options[selectEl.selectedIndex]?.text;
    if (!selectedValue) return;

    const yrsInput = prompt(`Enter years of experience for ${selectedText}:`, "1");
    if (yrsInput === null) {
      selectEl.value = '';
      return;
    }
    const years = parseFloat(yrsInput) || 0;
    const fullText = `${selectedText} (${years} yrs)`;

    const tag = document.createElement('span');
    tag.className = 'tag-badge';
    tag.dataset.formatted = fullText;
    tag.innerHTML = `${fullText} <span class="remove-btn">&times;</span>`;
    tag.querySelector('.remove-btn').addEventListener('click', () => tag.remove());
    containerEl.appendChild(tag);
    selectEl.value = '';
  });
}

function setupTagDropdown(selectId, containerId) {
  const selectEl = getElem(selectId);
  const containerEl = getElem(containerId);
  if (!selectEl || !containerEl) return;

  selectEl.addEventListener('change', () => {
    const selectedValue = selectEl.value;
    const selectedText = selectEl.options[selectEl.selectedIndex]?.text;
    if (!selectedValue) return;

    const tag = document.createElement('span');
    tag.className = 'tag-badge';
    tag.dataset.text = selectedText;
    tag.innerHTML = `${selectedText} <span class="remove-btn">&times;</span>`;
    tag.querySelector('.remove-btn').addEventListener('click', () => tag.remove());
    containerEl.appendChild(tag);
    selectEl.value = '';
  });
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = (error) => reject(error);
    reader.readAsDataURL(file);
  });
}

async function uploadSingleFile(file, folderPath) {
  if (!file) return null;
  const sanitizedFolderPath = folderPath.replace(/\s+/g, '_');
  const fileBase64 = await fileToBase64(file);

  const res = await fetch('/api/upload-document', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-user-id': getStoredUserId()
    },
    body: JSON.stringify({
      fileName: file.name,
      folderPath: sanitizedFolderPath,
      contentType: file.type || 'application/pdf',
      fileBase64: fileBase64
    })
  });

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(`Upload failed (${res.status}): ${errorData.message || errorData.error || res.statusText}`);
  }
  const data = await res.json();
  return data.fileUrl;
}

async function processAllDocumentUploads(candidateFolderName) {
  for (const [category, files] of Object.entries(pendingFiles)) {
    if (files && files.length > 0) {
      for (const file of files) {
        const folderPath = `${candidateFolderName}/${category}`;
        await uploadSingleFile(file, folderPath);
      }
    }
  }
}

async function handleCandidateSubmit(e) {
  e.preventDefault();

  const recruiterSelect = getElem('recruiterSelect');
  const sourceSelect = getElem('sourceSelect');
  const roleSelect = getElem('roleSelect');

  const firstName = getElem('firstName')?.value?.trim();
  const surname = getElem('surname')?.value?.trim();
  const email = getElem('email')?.value?.trim();

  if (!firstName || !surname || !email) {
    alert('Please fill in First Name, Surname, and Email Address.');
    return;
  }

  const saveBtn = e.target.querySelector('button[type="submit"]') || document.querySelector('.btn-primary');
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.textContent = 'Uploading Documents & Saving...';
  }

  try {
    const candidateFolderName = `${firstName}_${surname}`;
    await processAllDocumentUploads(candidateFolderName);

    const countryVal = getElem('countrySelect')?.value || getElem('countryOfResidence')?.value || 'South Africa';
    const locationVal = getElem('locationSelect')?.value || null;

    const currentCurrency = getCleanCurrencyCode(getElem('currentCurrencySelect')?.value);
    const expectedCurrency = getCleanCurrencyCode(getElem('expectedCurrencySelect')?.value);

    const rawCurrentRate = parseFloat(getElem('currentRateInput')?.value || getElem('currentRate')?.value) || null;
    const rawExpectedRate = parseFloat(getElem('expectedRateInput')?.value || getElem('expectedRate')?.value) || null;

    const currentStageName = STAGES[currentStageIndex];
    const resolvedStage = isCandidateFailed ? `Not Successful — ${currentStageName}` : currentStageName;

    const payload = {
      recruitId: editingRecruitId,
      recruiterId: recruiterSelect?.value || null,
      sourceId: sourceSelect?.value || null,
      roleId: roleSelect?.value || null,
      dateSourced: getElem('dateSourced')?.value || new Date().toISOString().split('T')[0],
      firstName: firstName,
      surname: surname,
      currentRole: getElem('currentRoleSelect')?.value || getElem('currentRole')?.value?.trim() || null,
      roleClassification: getElem('roleClassification')?.value?.trim() || null,
      countryOfResidence: countryVal,
      currentLocation: locationVal,
      seniorityLevel: getElem('senioritySelect')?.value || getElem('seniorityLevel')?.value || null,
      totalYearsExperience: getElem('totalExperience')?.value || getElem('totalYearsExperience')?.value || null,
      highestEducationLevel: getElem('highestEducationLevel')?.value || null,
      skills: JSON.stringify(Array.from(document.querySelectorAll('#skillsContainer .tag-badge')).map(b => b.dataset.formatted)),
      certifications: JSON.stringify(Array.from(document.querySelectorAll('#certsContainer .tag-badge')).map(b => b.dataset.text)),
      otherSkills: getElem('otherSkills')?.value?.trim() || null,
      comments: getElem('candidateComments')?.value?.trim() || '',
      noticePeriod: getElem('noticePeriod')?.value || '30 Days',
      
      currentCurrency: currentCurrency,
      currentRateFrequency: getElem('currentRateFrequency')?.value || getElem('currentFrequencySelect')?.value || 'Monthly',
      currentRateRaw: rawCurrentRate,
      currentRateOriginal: rawCurrentRate,

      expectedCurrency: expectedCurrency,
      expectedRateFrequency: getElem('expectedRateFrequency')?.value || getElem('expectedFrequencySelect')?.value || 'Monthly',
      expectedRateRaw: rawExpectedRate,
      expectedRateOriginal: rawExpectedRate,

      email: email,
      phone: getElem('phone')?.value?.trim() || null,
      idType: getElem('idType')?.value || null,
      idNumber: getElem('idNumber')?.value?.trim() || null,
      
      stage: resolvedStage,
      isFailed: isCandidateFailed ? 1 : 0,
      failedAtStage: isCandidateFailed ? (currentStageIndex + 1) : null,

      docCvStatus: pendingFiles.CV.length > 0 ? 'Uploaded' : (existingDocStatuses.docCvStatus || 'Pending'),
      docIdStatus: pendingFiles.ID_Visa.length > 0 ? 'Uploaded' : (existingDocStatuses.docIdStatus || 'Pending'),
      docPaySlipsStatus: pendingFiles.PaySlips.length > 0 ? pendingFiles.PaySlips.length : (existingDocStatuses.docPaySlipsStatus || 0),
      docCertsStatus: pendingFiles.Certifications.length > 0 ? 'Uploaded' : (existingDocStatuses.docCertsStatus || 'Pending'),
      docDegreesStatus: pendingFiles.Degrees.length > 0 ? 'Uploaded' : (existingDocStatuses.docDegreesStatus || 'Pending')
    };

    const targetUrl = editingRecruitId ? `/api/recruits?id=${editingRecruitId}` : '/api/recruits';
    const method = editingRecruitId ? 'PUT' : 'POST';

    const res = await fetch(targetUrl, {
      method: method,
      headers: {
        'Content-Type': 'application/json',
        'x-user-id': getStoredUserId()
      },
      body: JSON.stringify(payload)
    });

    if (res.status === 401 || res.status === 403) {
      localStorage.removeItem("user");
      sessionStorage.removeItem("user");
      window.location.href = "index.html";
      return;
    }

    const data = await res.json();
    if (!res.ok) throw new Error(data.error || data.message || 'Failed to save candidate.');

    alert(`Candidate successfully ${editingRecruitId ? 'updated' : 'created'}!`);
    window.location.href = 'manage-recruits.html';
  } catch (err) {
    console.error('Submission error:', err);
    alert(`Error saving candidate: ${err.message}`);
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = editingRecruitId ? 'Update Candidate' : 'Save Recruit';
    }
  }
}