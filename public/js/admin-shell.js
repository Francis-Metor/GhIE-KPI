const adminNavGroups = [
  {
    label: 'Members & registration',
    items: [
      ['Administration', '/admin/administration.html'],
      ['Members', '/admin/members.html'],
      ['Member documents', '/admin/member-documents.html'],
    ],
  },
  {
    label: 'Points & attendance',
    items: [
      ['Scoring', '/admin/scoring.html'],
      ['Awards', '/admin/awards.html'],
      ['Activities', '/admin/activities.html'],
      ['QR sessions', '/admin/qr-sessions.html'],
    ],
  },
  {
    label: 'Reports & insights',
    items: [
      ['Analytics', '/admin/analytics.html'],
      ['Leaderboard', '/admin/leaderboard.html'],
      ['Reports', '/admin/reports.html'],
    ],
  },
  {
    label: 'Site & system',
    items: [
      ['Settings', '/admin/settings.html'],
      ['Welcome Page Settings', '/admin/welcome-page.html'],
    ],
  },
];

const shell = document.getElementById('adminShell');
if (shell) {
  const current = location.pathname;
  const renderLink = ([label, href]) => {
    const active = current === href;
    return `<a class="${active ? 'active' : ''}" href="${href}"${active ? ' aria-current="page"' : ''}>${label}</a>`;
  };
  shell.innerHTML = `<header class="admin-topbar">
    <button id="menuToggle" type="button" aria-label="Open menu">Menu</button>
    <a class="admin-title" href="/admin/index.html">GhIE Student Chapter Admin Panel</a>
    <span id="who" class="admin-user"></span>
    <button class="admin-signout" id="signOut" type="button">Sign out</button>
  </header>
  <aside class="sidebar" id="sidebar">
    <nav aria-label="Admin navigation">
      ${renderLink(['Dashboard', '/admin/index.html'])}
      ${adminNavGroups.map(({ label, items }) => {
        const expanded = items.some(([, href]) => current === href);
        return `<details class="sidebar-group"${expanded ? ' open' : ''}>
          <summary>${label}</summary>
          <div class="sidebar-group-links">${items.map(renderLink).join('')}</div>
        </details>`;
      }).join('')}
    </nav>
  </aside>
  <div class="sidebar-backdrop" id="sidebarBackdrop"></div>`;
  const closeMenu = () => document.body.classList.remove('menu-open');
  document.getElementById('menuToggle').addEventListener('click', () => document.body.classList.toggle('menu-open'));
  document.getElementById('sidebarBackdrop').addEventListener('click', closeMenu);
  document.querySelectorAll('.sidebar a').forEach((link) => link.addEventListener('click', closeMenu));
  document.getElementById('signOut').addEventListener('click', () => signOut('/admin/login.html'));
}

async function loadAdminIdentity() {
  try {
    const { user } = await api('/api/auth/me');
    if (user?.role !== 'admin') {
      location.href = '/admin/login.html';
      return;
    }
    if ((user.adminRole || 'super') === 'sub') {
      location.href = '/admin/sub-admin.html';
      return;
    }
    const who = document.getElementById('who');
    if (who) who.textContent = user.email || '';
  } catch (err) {
    if (err.status === 401 || err.status === 403) location.href = '/admin/login.html';
    else throw err;
  }
}

loadAdminIdentity();
