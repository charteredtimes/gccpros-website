// Asks the live talent API for a made-up person's data without signing in. Every one of these must
// be refused. If one is not, a later deploy has dropped the sign-in check and the job fails.
// The requests carry no details and no file, so they cannot create or change anything.
const API = 'https://fufnvnvufmrhrzhcoeil.supabase.co/functions/v1/gccpros-api';
const EMAIL = 'privacy-check@example.com';
const GET = ['oppsCheckUserStatus', 'oppsUpdateProfile', 'oppsMyApplications', 'oppsPartnerDashboard', 'oppsSubmitKYC', 'oppsInitiateReferral'];
const POST = ['oppsUploadCV', 'oppsUploadAgreement', 'oppsUploadCheque', 'oppsUploadAddressProof', 'oppsUploadPhoto'];

(async () => {
  const open = [];
  for (const action of [...GET, ...POST]) {
    const r = await fetch(API + '?' + new URLSearchParams({ action, email: EMAIL }), POST.includes(action)
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' } : {});
    console.log(action, r.status);
    if (r.status !== 401) open.push(action + ' (' + r.status + ')');
  }
  const jobs = await fetch(API + '?action=oppsListJobs');
  if (!jobs.ok) open.push('oppsListJobs should be public but answered ' + jobs.status);
  if (open.length) { console.error('Check failed: ' + open.join(', ')); process.exit(1); }
  console.log('All talent actions ask for a sign-in.');
})();
