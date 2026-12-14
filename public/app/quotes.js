// Short, calming quotes shown under the home greeting. One per visit to the
// home screen, in a shuffled order that doesn't repeat until all have shown.
// Keep every entry short and accurately attributed: if a line's source is
// doubtful (lots of "Rumi" and "Lao Tzu" lines online are), leave it out.

export const QUOTES = [
  { text: 'Breathing in, I calm body and mind. Breathing out, I smile.', by: 'Thich Nhat Hanh, Zen teacher' },
  { text: 'Feelings come and go like clouds in a windy sky. Conscious breathing is my anchor.', by: 'Thich Nhat Hanh, Zen teacher' },
  { text: 'Smile, breathe, and go slowly.', by: 'Thich Nhat Hanh, Zen teacher' },
  { text: 'Nothing can bring you peace but yourself.', by: 'Ralph Waldo Emerson, essayist' },
  { text: 'Adopt the pace of nature: her secret is patience.', by: 'Ralph Waldo Emerson, essayist' },
  { text: 'All shall be well, and all shall be well, and all manner of thing shall be well.', by: 'Julian of Norwich, 14th-century mystic' },
  { text: '“Hope” is the thing with feathers that perches in the soul.', by: 'Emily Dickinson, poet' },
  { text: 'You can’t stop the waves, but you can learn to surf.', by: 'Jon Kabat-Zinn, mindfulness teacher' },
  { text: 'Almost everything will work again if you unplug it for a few minutes, including you.', by: 'Anne Lamott, author' },
  { text: 'You are the sky. Everything else is just the weather.', by: 'Pema Chödrön, Buddhist teacher' },
  { text: 'Very little is needed to make a happy life; it is all within yourself, in your way of thinking.', by: 'Marcus Aurelius, Meditations' },
  { text: 'Worry does not empty tomorrow of its sorrow. It empties today of its strength.', by: 'Corrie ten Boom, author' },
  { text: 'This too shall pass.', by: 'Old Persian saying' },
];

const KEY = 'ac_quote_order';

function shuffled(n) {
  const a = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// own: a message the family wrote in caregiver settings, or '' for none.
export function nextQuote(own = '') {
  const list = own ? [...QUOTES, { text: own, by: '' }] : QUOTES;
  let saved;
  try { saved = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { saved = null; }
  let { order, i, last } = saved && saved.n === list.length ? saved : { order: shuffled(list.length), i: 0, last: -1 };
  if (i >= order.length) {
    order = shuffled(list.length);
    if (order[0] === last && order.length > 1) [order[0], order[1]] = [order[1], order[0]];
    i = 0;
  }
  const pick = order[i];
  try { localStorage.setItem(KEY, JSON.stringify({ n: list.length, order, i: i + 1, last: pick })); } catch { /* private mode */ }
  return list[pick];
}
