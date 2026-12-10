const form = document.getElementById('form');
const msg = document.getElementById('msg');
const codeRow = document.getElementById('code-row');

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  msg.classList.add('hidden');
  const body = {
    username: form.username.value.trim(),
    password: form.password.value,
    code: form.code.value.trim(),
  };
  const res = await fetch('/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (res.ok) return location.replace('/');
  if (data.needCode) {
    codeRow.classList.remove('hidden');
    form.code.focus();
  }
  msg.textContent = data.error || 'Something went wrong. Please try again.';
  msg.classList.remove('hidden');
});
