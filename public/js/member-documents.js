document.getElementById('signOut').addEventListener('click', () => signOut('/auth/login.html'));

(async () => {
  try {
    const portal = await api('/api/member/portal');
    document.getElementById('who').textContent = portal.member.email || '';
    const documents = await api('/api/member/documents');
    document.getElementById('ecardDownload').hidden = !documents.ecardAvailable;
    document.getElementById('ecardUnavailable').hidden = documents.ecardAvailable;
    document.getElementById('certificateDownload').hidden = !documents.certificateAvailable;
    document.getElementById('certificateUnavailable').hidden = documents.certificateAvailable;
  } catch (error) {
    if (error.status === 401 || error.status === 403) location.href = '/auth/login.html';
    else document.getElementById('documentsError').textContent = error.message;
  }
})();
