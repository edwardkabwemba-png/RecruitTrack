function initSidebarUser() {
  const storedUser = JSON.parse(localStorage.getItem('user') || sessionStorage.getItem('user') || '{}');
  const fullName = storedUser.fullName || storedUser.FullName || storedUser.name || '';
  const userLabel = document.getElementById('sidebarUserName');
  if (userLabel && fullName) {
    userLabel.textContent = fullName;
  }
}

function signOutUser() {
  localStorage.removeItem('user');
  localStorage.removeItem('userId');
  sessionStorage.removeItem('user');
  sessionStorage.removeItem('userId');
  window.location.href = 'index.html';
}

document.addEventListener('DOMContentLoaded', initSidebarUser);