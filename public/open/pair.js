const form = document.getElementById('form');
const msg = document.getElementById('msg');

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  msg.classList.add('hidden');
  const res = await fetch('/api/pair', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: form.code.value.trim() }),
  });
  const data = await res.json().catch(() => ({}));
  if (res.ok) return location.replace('/');
  msg.textContent = data.error || 'Something went wrong. Please try again.';
  msg.classList.remove('hidden');
});
