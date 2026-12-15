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

function isUserAdmin(user) {
  const role = String(user?.role || user?.Role || user?.userRole || '').trim().toLowerCase();
  return role === 'admin';
}

function enforceAdminAccessAndSidebar() {
  const user = getStoredUser();
  const userId = user.userId || user.UserID || user.id || localStorage.getItem('userId') || sessionStorage.getItem('userId');
  const currentPage = window.location.pathname.split('/').pop().toLowerCase();

  // Redirect unauthenticated users on protected pages
  if (!userId && currentPage !== 'index.html' && currentPage !== '') {
    window.location.href = 'index.html';
    return;
  }

  const adminStatus = isUserAdmin(user);

  // 1. Block direct URL access to any Admin page for non-admins
  if (!adminStatus && ADMIN_PAGES.includes(currentPage)) {
    window.location.replace('dashboard.html');
    return;
  }

  // 2. Populate logged-in user label in sidebar footer
  const fullName = user.fullName || user.FullName || user.name || '';
  const userLabel = document.getElementById('sidebarUserName');
  if (userLabel && fullName) {
    userLabel.textContent = fullName;
  }

  // 3. Hide the ADMIN section title and nav list in the sidebar for Recruiters
  if (!adminStatus) {
    document.querySelectorAll('.sidebar .nav-section-title').forEach(titleEl => {
      if (titleEl.textContent.trim().toUpperCase() === 'ADMIN') {
        const nextNavList = titleEl.nextElementSibling;
        if (nextNavList && nextNavList.classList.contains('nav-list')) {
          nextNavList.style.display = 'none';
        }
        titleEl.style.display = 'none';
      }
    });

    // Fallback: hide any individual admin links if custom markup is used
    document.querySelectorAll('.sidebar a.nav-link').forEach(link => {
      const href = (link.getAttribute('href') || '').split('?')[0].trim().toLowerCase();
      if (ADMIN_PAGES.includes(href)) {
        const li = link.closest('li');
        if (li) li.style.display = 'none';
        else link.style.display = 'none';
      }
    });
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