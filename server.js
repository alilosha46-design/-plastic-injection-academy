const express = require('express');
const session = require('express-session');
const SQLiteStore = require('connect-sqlite3')(session);
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');

const app = express();
const db = new Database('learning-platform.db');
const PORT = process.env.PORT || 3000;
const SESSION_SECRET = process.env.SESSION_SECRET;
if (!SESSION_SECRET) {
  console.error('ضع SESSION_SECRET في متغيرات البيئة قبل التشغيل.');
  process.exit(1);
}

db.pragma('journal_mode = WAL');
db.exec(`
CREATE TABLE IF NOT EXISTS users (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 name TEXT NOT NULL,
 email TEXT NOT NULL UNIQUE,
 password_hash TEXT NOT NULL,
 role TEXT NOT NULL DEFAULT 'student',
 created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS lessons (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 title TEXT NOT NULL,
 description TEXT DEFAULT '',
 video_url TEXT DEFAULT '',
 content TEXT DEFAULT '',
 created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS questions (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 lesson_id INTEGER NOT NULL,
 question TEXT NOT NULL,
 options TEXT NOT NULL,
 correct_index INTEGER NOT NULL,
 FOREIGN KEY(lesson_id) REFERENCES lessons(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS results (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER NOT NULL,
 lesson_id INTEGER NOT NULL,
 score INTEGER NOT NULL,
 total INTEGER NOT NULL,
 created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
`);

const adminEmail = (process.env.ADMIN_EMAIL || '').toLowerCase();
const adminPassword = process.env.ADMIN_PASSWORD || '';
if (adminEmail && adminPassword) {
  const existing = db.prepare('SELECT id FROM users WHERE email=?').get(adminEmail);
  if (!existing) {
    const hash = bcrypt.hashSync(adminPassword, 12);
    db.prepare('INSERT INTO users(name,email,password_hash,role) VALUES(?,?,?,?)')
      .run(process.env.ADMIN_NAME || 'مدير المنصة', adminEmail, hash, 'admin');
  }
}

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false }));
app.use(session({
  store: new SQLiteStore({ db: 'sessions.db', dir: '.' }),
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 1000 * 60 * 60 * 8 }
}));
app.use(express.static(path.join(__dirname, 'public')));
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false });

const safeUser = u => ({ id: u.id, name: u.name, email: u.email, role: u.role });
function requireAuth(req, res, next) {
  if (!req.session.user) return res.status(401).json({ error: 'سجّل الدخول أولاً.' });
  next();
}
function requireAdmin(req, res, next) {
  if (!req.session.user || req.session.user.role !== 'admin') return res.status(403).json({ error: 'هذه الصفحة للمدير فقط.' });
  next();
}

app.get('/api/me', (req, res) => res.json({ user: req.session.user || null }));
app.post('/api/register', authLimiter, async (req, res) => {
  const name = String(req.body.name || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  if (name.length < 2 || name.length > 80) return res.status(400).json({ error: 'اكتب اسماً صحيحاً.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'البريد الإلكتروني غير صحيح.' });
  if (password.length < 8) return res.status(400).json({ error: 'كلمة المرور يجب أن تكون 8 أحرف على الأقل.' });
  try {
    const hash = await bcrypt.hash(password, 12);
    const info = db.prepare('INSERT INTO users(name,email,password_hash) VALUES(?,?,?)').run(name, email, hash);
    const user = safeUser(db.prepare('SELECT * FROM users WHERE id=?').get(info.lastInsertRowid));
    req.session.user = user;
    res.json({ user });
  } catch (e) {
    if (String(e).includes('UNIQUE')) return res.status(409).json({ error: 'هذا البريد مسجل بالفعل.' });
    res.status(500).json({ error: 'تعذر إنشاء الحساب.' });
  }
});
app.post('/api/login', authLimiter, async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const user = db.prepare('SELECT * FROM users WHERE email=?').get(email);
  if (!user || !(await bcrypt.compare(password, user.password_hash))) return res.status(401).json({ error: 'البريد أو كلمة المرور غير صحيحة.' });
  req.session.user = safeUser(user);
  res.json({ user: req.session.user });
});
app.post('/api/logout', (req, res) => req.session.destroy(() => res.json({ ok: true })));

app.get('/api/lessons', requireAuth, (req, res) => {
  const lessons = db.prepare('SELECT id,title,description,video_url,content,created_at FROM lessons ORDER BY id DESC').all();
  res.json({ lessons });
});
app.get('/api/lessons/:id/quiz', requireAuth, (req, res) => {
  const lessonId = Number(req.params.id);
  const questions = db.prepare('SELECT id,question,options FROM questions WHERE lesson_id=?').all(lessonId)
    .map(q => ({ ...q, options: JSON.parse(q.options) }));
  res.json({ questions });
});
app.post('/api/lessons/:id/submit', requireAuth, (req, res) => {
  const lessonId = Number(req.params.id);
  const answers = req.body.answers || {};
  const questions = db.prepare('SELECT id,correct_index FROM questions WHERE lesson_id=?').all(lessonId);
  if (!questions.length) return res.status(400).json({ error: 'لا يوجد امتحان لهذا الدرس بعد.' });
  let score = 0;
  questions.forEach(q => { if (Number(answers[q.id]) === q.correct_index) score++; });
  db.prepare('INSERT INTO results(user_id,lesson_id,score,total) VALUES(?,?,?,?)')
    .run(req.session.user.id, lessonId, score, questions.length);
  res.json({ score, total: questions.length });
});

app.get('/api/admin/summary', requireAdmin, (req, res) => {
  res.json({
    students: db.prepare("SELECT COUNT(*) n FROM users WHERE role='student'").get().n,
    lessons: db.prepare('SELECT COUNT(*) n FROM lessons').get().n,
    results: db.prepare('SELECT COUNT(*) n FROM results').get().n
  });
});
app.post('/api/admin/lessons', requireAdmin, (req, res) => {
  const { title, description = '', video_url = '', content = '' } = req.body;
  if (!String(title || '').trim()) return res.status(400).json({ error: 'عنوان الدرس مطلوب.' });
  const info = db.prepare('INSERT INTO lessons(title,description,video_url,content) VALUES(?,?,?,?)')
    .run(String(title).trim(), description, video_url, content);
  res.json({ id: info.lastInsertRowid });
});
app.post('/api/admin/lessons/:id/questions', requireAdmin, (req, res) => {
  const { question, options, correct_index } = req.body;
  if (!question || !Array.isArray(options) || options.length < 2 || !Number.isInteger(correct_index) || correct_index < 0 || correct_index >= options.length)
    return res.status(400).json({ error: 'راجع بيانات السؤال والاختيارات والإجابة الصحيحة.' });
  const info = db.prepare('INSERT INTO questions(lesson_id,question,options,correct_index) VALUES(?,?,?,?)')
    .run(Number(req.params.id), question, JSON.stringify(options), correct_index);
  res.json({ id: info.lastInsertRowid });
});
app.get('/api/admin/results', requireAdmin, (req, res) => {
  res.json({ results: db.prepare(`SELECT results.*, users.name, users.email, lessons.title
    FROM results JOIN users ON users.id=results.user_id
    JOIN lessons ON lessons.id=results.lesson_id ORDER BY results.id DESC LIMIT 200`).all() });
});

app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.listen(PORT, () => console.log(`Learning platform running on http://localhost:${PORT}`));
