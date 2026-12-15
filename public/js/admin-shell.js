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
  shell.innerHTML = `<aside class="sidebar" id="sidebar">
    <a class="brand" href="/admin/index.html">ClubPoint <span>Admin</span></a>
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
    <div class="sidebar-bottom"><span id="who" class="sidebar-user"></span><button class="sidebar-signout" id="signOut">Sign out</button></div>
  </aside>
  <div class="mobile-bar"><button id="menuToggle" aria-label="Open menu">Menu</button><strong>ClubPoint Admin</strong></div>
  <div class="sidebar-backdrop" id="sidebarBackdrop"></div>`;
  const closeMenu = () => document.body.classList.remove('menu-open');
  document.getElementById('menuToggle').addEventListener('click', () => document.body.classList.toggle('menu-open'));
  document.getElementById('sidebarBackdrop').addEventListener('click', closeMenu);
  document.querySelectorAll('.sidebar a').forEach((link) => link.addEventListener('click', closeMenu));
  document.getElementById('signOut').addEventListener('click', () => signOut('/admin/login.html'));
}

async function loadAdminIdentity() {
  try {
    const { admins, currentUserId } = await api('/api/admin/admins');
    const me = admins.find((admin) => admin._id === currentUserId);
    const who = document.getElementById('who');
    if (who) who.textContent = me ? me.email : '';
  } catch (err) {
    if (err.status === 401 || err.status === 403) location.href = '/admin/login.html';
    else throw err;
  }
}

loadAdminIdentity();
