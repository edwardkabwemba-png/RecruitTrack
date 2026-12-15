const ADMIN_PAGES = [
  'users.html',
  'positions.html',
  'sources.html',
  'clients.html',
  'skills.html',
  'certifications.html',
  'duplicate-review.html'
];

function getStoredUser() {
  try {
    return JSON.parse(localStorage.getItem('user') || sessionStorage.getItem('user') || '{}');
  } catch (e) {
    return {};
  }
}

function saveStoredUser(updatedUser) {
  const serialized = JSON.stringify(updatedUser);
  if (localStorage.getItem('user') !== null) {
    localStorage.setItem('user', serialized);
  } else {
    sessionStorage.setItem('user', serialized);
  }
}

function isUserAdmin(user) {
  const role = String(user?.role || user?.Role || user?.userRole || '').trim().toLowerCase();
  return role === 'admin';
}

function setAdminSidebarVisibility(visible) {
  const displayVal = visible ? '' : 'none';

  document.querySelectorAll('.sidebar .nav-section-title').forEach(titleEl => {
    if (titleEl.textContent.trim().toUpperCase() === 'ADMIN') {
      const nextNavList = titleEl.nextElementSibling;
      if (nextNavList && nextNavList.classList.contains('nav-list')) {
        nextNavList.style.display = displayVal;
      }
      titleEl.style.display = displayVal;
    }
  });

  // Fallback: toggle any individual admin links if custom markup is used
  document.querySelectorAll('.sidebar a.nav-link').forEach(link => {
    const href = (link.getAttribute('href') || '').split('?')[0].trim().toLowerCase();
    if (ADMIN_PAGES.includes(href)) {
      const li = link.closest('li');
      if (li) li.style.display = displayVal;
      else link.style.display = displayVal;
    }
  });
}

async function resolveUserRoleFromDb(user, userId) {
  if (user.role || user.Role || user.userRole) {
    return isUserAdmin(user);
  }

  try {
    const res = await fetch(`/api/dashboard?userId=${encodeURIComponent(userId)}`, {
      headers: { 'x-user-id': String(userId) }
    });

    if (res.ok) {
      const data = await res.json();
      const dbRole = data?.currentUser?.role || data?.currentUser?.Role || '';
      if (dbRole) {
        user.role = dbRole;
        if (!user.fullName && data?.currentUser?.name) {
          user.fullName = data.currentUser.name;
        }
        saveStoredUser(user);
        return isUserAdmin(user);
      }
    }
  } catch (err) {
    console.warn('Could not verify user role from dbo.Users:', err);
  }

  return false;
}

async function enforceAdminAccessAndSidebar() {
  const user = getStoredUser();
  const userId = user.userId || user.UserID || user.id || localStorage.getItem('userId') || sessionStorage.getItem('userId');
  const currentPage = window.location.pathname.split('/').pop().toLowerCase();

  // Redirect unauthenticated users on protected pages
  if (!userId && currentPage !== 'index.html' && currentPage !== '') {
    window.location.href = 'index.html';
    return;
  }

  // Hide ADMIN section initially until role is verified
  setAdminSidebarVisibility(false);

  const adminStatus = await resolveUserRoleFromDb(user, userId);

  // Populate logged-in user label in sidebar footer
  const fullName = user.fullName || user.FullName || user.name || '';
  const userLabel = document.getElementById('sidebarUserName');
  if (userLabel && fullName) {
    userLabel.textContent = fullName;
  }

  if (adminStatus) {
    setAdminSidebarVisibility(true);
  } else if (ADMIN_PAGES.includes(currentPage)) {
    window.location.replace('dashboard.html');
  }
}

function signOutUser() {
  localStorage.removeItem('user');
  localStorage.removeItem('userId');
  sessionStorage.removeItem('user');
  sessionStorage.removeItem('userId');
  window.location.href = 'index.html';
}

document.addEventListener('DOMContentLoaded', enforceAdminAccessAndSidebar);