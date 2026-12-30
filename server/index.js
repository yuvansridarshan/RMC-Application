require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const nodemailer = require('nodemailer');
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');
const db = require('./db');

const app = express();
const PORT = process.env.PORT || 5000;
const isVercel = process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME;
const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || (isVercel ? '/tmp/uploads' : './uploads'));
const AUTH_SECRET = process.env.AUTH_SECRET || crypto.createHash('sha256').update(process.env.ADMIN_PASS || 'rmc2026-internal-secret').digest('hex');

if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

// Signed Auth Token Helpers (HMAC-SHA256)
function signAuthToken(payload, ttlSeconds = 12 * 60 * 60) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const body = Buffer.from(JSON.stringify({ ...payload, exp })).toString('base64url');
  const sig = crypto.createHmac('sha256', AUTH_SECRET).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

function verifyAuthToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', AUTH_SECRET).update(`${header}.${body}`).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (decoded.exp && decoded.exp < Math.floor(Date.now() / 1000)) return null;
    return decoded;
  } catch {
    return null;
  }
}

function extractAuthToken(req) {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  if (req.query && typeof req.query.token === 'string' && req.query.token) {
    return req.query.token;
  }
  return null;
}

function requireAuth(req, res, next) {
  const token = extractAuthToken(req);
  const user = verifyAuthToken(token);
  if (!user) {
    return res.status(401).json({ success: false, error: 'Authentication required. Please log in.' });
  }
  req.user = user;
  next();
}

function requireAdmin(req, res, next) {
  requireAuth(req, res, () => {
    if (req.user.type !== 'admin') {
      return res.status(403).json({ success: false, error: 'Admin privileges required.' });
    }
    if (req.user.mustResetPassword && req.path !== '/api/admin/reset-password') {
      return res.status(403).json({ success: false, mustResetPassword: true, error: 'First-time password reset required.' });
    }
    next();
  });
}

function canStudentAccessApplication(user, appRecord) {
  if (!user || !appRecord) return false;
  if (user.type === 'admin') return true;
  if (user.type !== 'student') return false;
  if (user.applicationId && Number(user.applicationId) === Number(appRecord.id)) return true;

  const userPhone = normalizePhone(user.student_number || user.father_number);
  const appPhones = [
    normalizePhone(appRecord.student_mobile),
    normalizePhone(appRecord.father_mobile),
    normalizePhone(appRecord.mother_mobile)
  ].filter(Boolean);

  if (userPhone && appPhones.includes(userPhone)) return true;
  if (
    user.student_name &&
    appRecord.candidate_name &&
    String(user.student_name).trim().toLowerCase() === String(appRecord.candidate_name).trim().toLowerCase()
  ) {
    return true;
  }
  return false;
}

// Restricted CORS Middleware
const allowedOrigins = new Set(
  [
    'http://localhost:5000',
    'http://127.0.0.1:5000',
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'https://rmc-application.vercel.app',
    'https://rmcapplication.campus-notes.in',
    ...(process.env.VERCEL_URL ? [`https://${process.env.VERCEL_URL}`] : []),
    ...(process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(',').map(s => s.trim()).filter(Boolean) : [])
  ]
);

app.use(cors({
  origin(origin, callback) {
    // Allow same-origin / server-to-server requests with no Origin header, or explicitly allowlisted origins
    if (!origin || allowedOrigins.has(origin)) {
      return callback(null, true);
    }
    return callback(new Error('Not allowed by CORS'));
  },
  credentials: true
}));
app.use(express.json({ limit: '20mb' }));
app.use(express.urlencoded({ extended: true, limit: '20mb' }));

// Authenticated file serving for /uploads (no public static exposure)
app.get('/uploads/:filename', requireAuth, (req, res) => {
  const safeName = path.basename(req.params.filename || '');
  if (!safeName || safeName !== req.params.filename) {
    return res.status(400).json({ success: false, error: 'Invalid filename.' });
  }

  const filePath = path.join(UPLOAD_DIR, safeName);
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ success: false, error: 'File not found.' });
  }

  if (req.user.type !== 'admin') {
    const fileUrl = `/uploads/${safeName}`;
    const doc = db.prepare('SELECT application_id FROM application_documents WHERE file_path = ? LIMIT 1').get(fileUrl);
    if (doc) {
      const appRecord = db.prepare('SELECT * FROM applications WHERE id = ?').get(doc.application_id);
      if (!canStudentAccessApplication(req.user, appRecord)) {
        return res.status(403).json({ success: false, error: 'Access denied to this document.' });
      }
    } else {
      const linkedApp = db.prepare(`
        SELECT * FROM applications
        WHERE candidate_photo_url = ? OR bond1_file_url = ? OR bond2_file_url = ?
           OR bond3_file_url = ? OR bond4_file_url = ? OR bond5_file_url = ?
        LIMIT 1
      `).get(fileUrl, fileUrl, fileUrl, fileUrl, fileUrl, fileUrl);
      if (linkedApp && !canStudentAccessApplication(req.user, linkedApp)) {
        return res.status(403).json({ success: false, error: 'Access denied to this document.' });
      }
    }
  }

  return res.sendFile(filePath);
});

// Admin Login Endpoint (admin1..admin5 with first-time password reset)
app.post('/api/admin/login', (req, res) => {
  const { username, password } = req.body || {};
  const cleanUser = String(username || '').trim().toLowerCase();
  const cleanPass = String(password || '');

  if (!cleanUser || !cleanPass) {
    return res.status(400).json({
      success: false,
      error: 'Admin username and password are required.'
    });
  }

  const adminRecord = db.prepare('SELECT * FROM admins WHERE LOWER(username) = ?').get(cleanUser);
  if (!adminRecord || !verifyPassword(cleanPass, adminRecord.password_hash)) {
    return res.status(401).json({
      success: false,
      error: 'Invalid admin username or password.'
    });
  }

  const mustResetPassword = Boolean(adminRecord.must_reset_password);
  const token = signAuthToken({
    type: 'admin',
    adminId: adminRecord.id,
    role: adminRecord.role,
    username: adminRecord.username,
    name: adminRecord.display_name,
    mustResetPassword
  });

  res.json({
    success: true,
    token,
    mustResetPassword,
    admin: {
      type: 'admin',
      id: adminRecord.id,
      role: adminRecord.role,
      username: adminRecord.username,
      name: adminRecord.display_name,
      mustResetPassword
    }
  });
});

// Admin First-Time / Self-Service Password Reset
app.post('/api/admin/reset-password', requireAuth, (req, res) => {
  if (req.user.type !== 'admin' || !req.user.adminId) {
    return res.status(403).json({ success: false, error: 'Admin privileges required.' });
  }

  const { new_password, confirm_password } = req.body || {};
  const newPass = String(new_password || '');
  const confirmPass = String(confirm_password || '');

  if (newPass.length < 6) {
    return res.status(400).json({ success: false, error: 'New password must be at least 6 characters.' });
  }
  if (newPass === 'admin@123') {
    return res.status(400).json({ success: false, error: 'Please choose a new password different from the default password.' });
  }
  if (newPass !== confirmPass) {
    return res.status(400).json({ success: false, error: 'New password and confirm password do not match.' });
  }

  const now = new Date().toISOString();
  const nextHash = hashPassword(newPass);
  db.prepare('UPDATE admins SET password_hash = ?, must_reset_password = 0, updated_at = ? WHERE id = ?')
    .run(nextHash, now, req.user.adminId);

  const updatedAdmin = db.prepare('SELECT * FROM admins WHERE id = ?').get(req.user.adminId);
  const token = signAuthToken({
    type: 'admin',
    adminId: updatedAdmin.id,
    role: updatedAdmin.role,
    username: updatedAdmin.username,
    name: updatedAdmin.display_name,
    mustResetPassword: false
  });

  res.json({
    success: true,
    message: 'Password updated successfully.',
    token,
    admin: {
      type: 'admin',
      id: updatedAdmin.id,
      role: updatedAdmin.role,
      username: updatedAdmin.username,
      name: updatedAdmin.display_name,
      mustResetPassword: false
    }
  });
});

// File upload configuration with Multer
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, UPLOAD_DIR);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    const uniqueName = `${Date.now()}-${uuidv4().substring(0, 8)}${ext}`;
    cb(null, uniqueName);
  }
});

const fileFilter = (req, file, cb) => {
  const allowedMimes = [
    'image/jpeg',
    'image/png',
    'image/webp',
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ];
  if (allowedMimes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error('Invalid file type. Only JPEG, PNG, WEBP, PDF, and DOC/DOCX files are allowed.'), false);
  }
};

const upload = multer({
  storage,
  limits: { fileSize: parseInt(process.env.MAX_FILE_SIZE, 10) || 10 * 1024 * 1024 },
  fileFilter
});

// Helper: Generate unique application number
function generateApplicationNo() {
  const year = new Date().getFullYear();
  const row = db.prepare('SELECT COUNT(*) as count FROM applications').get();
  const nextSeq = (row.count + 1).toString().padStart(4, '0');
  const rand = Math.floor(100 + Math.random() * 900);
  return `RMC-${year}-${nextSeq}-${rand}`;
}

// Validation logic for submitted applications
function validateApplication(data, isDraft = false) {
  const errors = [];

  if (isDraft) {
    if (!data.candidate_name && !data.student_email && !data.student_mobile) {
      errors.push('Please provide at least a Candidate Name, Email, or Mobile to save a draft.');
    }
    return errors;
  }

  // Mandatory Candidate Details
  if (!data.candidate_name || data.candidate_name.trim().length === 0) {
    errors.push('Candidate Name (as in School Transfer Certificate) is required.');
  }
  if (!data.gender) {
    errors.push('Gender is required.');
  }
  if (!data.neet_roll_no || data.neet_roll_no.trim().length === 0) {
    errors.push('NEET Roll No. is required.');
  }
  if (data.neet_marks === undefined || data.neet_marks === null || data.neet_marks === '') {
    errors.push('NEET Marks (out of 720) is required.');
  } else {
    const marks = Number(data.neet_marks);
    if (isNaN(marks) || marks < 0 || marks > 720) {
      errors.push('NEET Marks must be a valid number between 0 and 720.');
    }
  }
  if (!data.category) {
    errors.push('Category (Gen / BC / MBC / SC / ST / EWS / PWD) is required.');
  }
  if (!data.mode_of_admission) {
    errors.push('Mode of Admission (Round 1 / Round 2 / Mop-up / Stray) is required.');
  }
  if (!data.allotted_quota) {
    errors.push('Allotted Quota (Govt. / Magt. / NRI) is required.');
  }
  if (!data.allotment_in) {
    errors.push('Allotment in Round is required.');
  }
  if (!data.allotted_category) {
    errors.push('Allotted Category is required.');
  }
  if (!data.student_type) {
    errors.push('Student Type (Day Scholar / Hosteller) is required.');
  }
  if (!data.date_of_birth) {
    errors.push('Date of Birth is required.');
  }
  if (!data.student_mobile || !/^\d{10}$/.test(data.student_mobile.replace(/[^0-9]/g, ''))) {
    errors.push('Valid 10-digit Student Mobile Number is required.');
  }
  if (!data.student_email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.student_email)) {
    errors.push('Valid Student Email Address is required.');
  }
  if (!data.student_aadhar || !/^\d{12}$/.test(data.student_aadhar.replace(/[^0-9]/g, ''))) {
    errors.push('Valid 12-digit Student Aadhaar Number is required.');
  }
  if (!data.identification_mark_1) {
    errors.push('Identification Mark 1 is required.');
  }

  // Parent Details
  if (!data.father_name && !data.mother_name) {
    errors.push("Either Father's Name or Mother's Name is required.");
  }
  if (!data.father_mobile && !data.mother_mobile) {
    errors.push("At least one parent's contact mobile number is required.");
  }
  if (!data.address_street || !data.address_district || !data.address_pincode || !data.address_state) {
    errors.push('Complete Residential Address (Street, District, State, Pin Code) is required.');
  }

  // Qualifying Examination Checks
  if (data.marks && Array.isArray(data.marks)) {
    const totalRow = data.marks.find(m => m.subject_name.toLowerCase().includes('total'));
    if (totalRow && totalRow.percentage !== undefined) {
      const pct = Number(totalRow.percentage);
      const cat = (data.category || '').toUpperCase();
      let minRequired = 50;
      if (cat === 'BC' || cat === 'MBC' || cat === 'SC' || cat === 'ST') {
        minRequired = 40;
      } else if (cat === 'PWD') {
        minRequired = 45;
      }
      if (!isNaN(pct) && pct < minRequired) {
        errors.push(`Total percentage in qualifying exam (${pct}%) does not meet the minimum eligibility requirement of ${minRequired}% for category ${data.category}.`);
      }
    }
  }

  // Mandatory Declarations & Undertakings
  if (!data.ia_parent_undertaking_agreed) {
    errors.push("Parent's Undertaking regarding Internal Assessment marks and attendance must be agreed.");
  }
  if (!data.annexure1_undertaking_agreed) {
    errors.push('Annexure I (Hostel & Day Scholar Rules) Undertaking must be agreed.');
  }
  if (!data.course_undertaking_agreed) {
    errors.push('Course Completion Undertaking must be agreed.');
  }
  if (!data.dress_code_agreed) {
    errors.push("Medical Students' Dress Code Undertaking must be agreed.");
  }
  if (!data.rules_declaration_agreed) {
    errors.push('Rules & Regulations Declaration must be agreed.');
  }
  if (!data.candidate_declaration_agreed) {
    errors.push('Candidate Declaration (Page 14) must be accepted.');
  }
  if (!data.parent_declaration_agreed) {
    errors.push('Parent / Guardian Declaration (Page 14) must be accepted.');
  }

  return errors;
}

// 1. Single & Multiple Document Upload API (Authenticated)
app.post('/api/upload', requireAuth, upload.single('file'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, error: 'No file uploaded or file type rejected.' });
  }

  const relativeUrl = `/uploads/${req.file.filename}`;
  res.json({
    success: true,
    file: {
      originalName: req.file.originalname,
      filename: req.file.filename,
      mimetype: req.file.mimetype,
      size: req.file.size,
      url: relativeUrl
    }
  });
});

// 2. Fetch Anti-Ragging Committee List
app.get('/api/committee', (req, res) => {
  try {
    const members = db.prepare('SELECT * FROM anti_ragging_committee ORDER BY id ASC').all();
    res.json({ success: true, committee: members });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 3. Application Statistics
app.get('/api/stats', (req, res) => {
  try {
    const total = db.prepare('SELECT COUNT(*) as count FROM applications').get().count;
    const submitted = db.prepare("SELECT COUNT(*) as count FROM applications WHERE status = 'submitted'").get().count;
    const drafts = db.prepare("SELECT COUNT(*) as count FROM applications WHERE status = 'draft'").get().count;
    const verified = db.prepare("SELECT COUNT(*) as count FROM applications WHERE status = 'verified'").get().count;
    const approved = db.prepare("SELECT COUNT(*) as count FROM applications WHERE status = 'approved'").get().count;

    const categories = db.prepare(`
      SELECT category, COUNT(*) as count 
      FROM applications 
      WHERE category IS NOT NULL AND category != '' 
      GROUP BY category
    `).all();

    const quotas = db.prepare(`
      SELECT allotted_quota, COUNT(*) as count 
      FROM applications 
      WHERE allotted_quota IS NOT NULL AND allotted_quota != '' 
      GROUP BY allotted_quota
    `).all();

    res.json({
      success: true,
      stats: {
        total,
        submitted,
        drafts,
        verified,
        approved,
        categories,
        quotas
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 4. List Applications with Search & Filter (Admin only)
app.get('/api/applications', requireAdmin, (req, res) => {
  try {
    const { search, status, category, quota } = req.query;
    let query = 'SELECT * FROM applications WHERE 1=1';
    const params = [];

    if (status) {
      query += ' AND status = ?';
      params.push(status);
    }
    if (category) {
      query += ' AND category = ?';
      params.push(category);
    }
    if (quota) {
      query += ' AND allotted_quota = ?';
      params.push(quota);
    }
    if (search) {
      query += ' AND (application_no LIKE ? OR candidate_name LIKE ? OR neet_roll_no LIKE ? OR student_email LIKE ? OR student_mobile LIKE ? OR father_mobile LIKE ? OR mother_mobile LIKE ?)';
      const s = `%${search}%`;
      params.push(s, s, s, s, s, s, s);
    }

    query += ' ORDER BY id DESC';

    const applications = db.prepare(query).all(...params);
    res.json({ success: true, count: applications.length, applications });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 5. Lookup Application by Application No, Email, or NEET Roll No (Authenticated; Aadhaar lookup removed)
app.get('/api/applications/lookup/:identifier', requireAuth, (req, res) => {
  try {
    const identifier = req.params.identifier.trim();
    const appRecord = db.prepare(`
      SELECT * FROM applications 
      WHERE application_no = ? OR student_email = ? OR neet_roll_no = ?
      ORDER BY id DESC LIMIT 1
    `).get(identifier, identifier, identifier);

    if (!appRecord) {
      return res.status(404).json({ success: false, error: 'Application not found with the provided details.' });
    }

    if (!canStudentAccessApplication(req.user, appRecord)) {
      return res.status(403).json({ success: false, error: 'You are not authorized to access this application.' });
    }

    const marks = db.prepare('SELECT * FROM qualifying_exam_marks WHERE application_id = ?').all(appRecord.id);
    const iaSubjects = db.prepare('SELECT * FROM ia_assessment_subjects WHERE application_id = ?').all(appRecord.id);
    const documents = db.prepare('SELECT * FROM application_documents WHERE application_id = ?').all(appRecord.id);

    res.json({
      success: true,
      application: {
        ...appRecord,
        marks,
        ia_subjects: iaSubjects,
        documents
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 6. Get Single Application by ID (Admin or Owning Student)
app.get('/api/applications/:id', requireAuth, (req, res) => {
  try {
    const appRecord = db.prepare('SELECT * FROM applications WHERE id = ?').get(req.params.id);
    if (!appRecord) {
      return res.status(404).json({ success: false, error: 'Application not found' });
    }

    if (!canStudentAccessApplication(req.user, appRecord)) {
      return res.status(403).json({ success: false, error: 'You are not authorized to access this application.' });
    }

    const marks = db.prepare('SELECT * FROM qualifying_exam_marks WHERE application_id = ?').all(appRecord.id);
    const iaSubjects = db.prepare('SELECT * FROM ia_assessment_subjects WHERE application_id = ?').all(appRecord.id);
    const documents = db.prepare('SELECT * FROM application_documents WHERE application_id = ?').all(appRecord.id);

    res.json({
      success: true,
      application: {
        ...appRecord,
        marks,
        ia_subjects: iaSubjects,
        documents
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 6B. Delete Single Application by ID (Admin only)
app.delete('/api/applications/:id', requireAdmin, (req, res) => {
  try {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT id FROM applications WHERE id = ?').get(id);
    if (!existing) {
      return res.status(404).json({ success: false, error: 'Application not found' });
    }
    db.prepare('DELETE FROM applications WHERE id = ?').run(id);
    res.json({ success: true, message: 'Application deleted successfully.', id });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Helper: Save Child Tables
function saveChildRecords(appId, marks, iaSubjects, documents) {
  if (Array.isArray(marks) && marks.length > 0) {
    db.prepare('DELETE FROM qualifying_exam_marks WHERE application_id = ?').run(appId);
    const insertMark = db.prepare(`
      INSERT INTO qualifying_exam_marks (application_id, subject_name, max_marks, marks_obtained, percentage)
      VALUES (?, ?, ?, ?, ?)
    `);
    for (const m of marks) {
      insertMark.run(
        appId,
        m.subject_name || 'Subject',
        m.max_marks !== undefined ? Number(m.max_marks) : 0,
        m.marks_obtained !== undefined ? Number(m.marks_obtained) : 0,
        m.percentage !== undefined ? Number(m.percentage) : 0
      );
    }
  }

  if (Array.isArray(iaSubjects) && iaSubjects.length > 0) {
    db.prepare('DELETE FROM ia_assessment_subjects WHERE application_id = ?').run(appId);
    const insertIA = db.prepare(`
      INSERT INTO ia_assessment_subjects (application_id, subject_name, attendance_percentage, theory_percentage, practical_percentage, lesser_percentage)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const ia of iaSubjects) {
      insertIA.run(
        appId,
        ia.subject_name || 'Subject',
        ia.attendance_percentage !== undefined ? Number(ia.attendance_percentage) : 0,
        ia.theory_percentage !== undefined ? Number(ia.theory_percentage) : 0,
        ia.practical_percentage !== undefined ? Number(ia.practical_percentage) : 0,
        ia.lesser_percentage !== undefined ? Number(ia.lesser_percentage) : 0
      );
    }
  }

  if (Array.isArray(documents) && documents.length > 0) {
    const insertDoc = db.prepare(`
      INSERT INTO application_documents (application_id, doc_type, file_name, file_path, file_size, mime_type, uploaded_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (const doc of documents) {
      if (doc.file_path && !doc.id) {
        insertDoc.run(
          appId,
          doc.doc_type || 'document',
          doc.file_name || 'document',
          doc.file_path,
          doc.file_size || 0,
          doc.mime_type || 'application/octet-stream',
          new Date().toISOString()
        );
      }
    }
  }
}

// 7. Save Draft Application
app.post('/api/applications/draft', (req, res) => {
  try {
    const body = req.body;
    const errors = validateApplication(body, true);
    if (errors.length > 0) {
      return res.status(400).json({ success: false, errors });
    }

    const now = new Date().toISOString();
    let appRecord = null;

    if (body.application_no) {
      appRecord = db.prepare('SELECT * FROM applications WHERE application_no = ?').get(body.application_no);
    }

    if (appRecord) {
      // Update existing draft
      const updateStmt = db.prepare(`
        UPDATE applications SET
          roll_no = ?, candidate_photo_url = ?, updated_at = ?,
          mode_of_admission = ?, admission_no = ?, allotted_quota = ?, dme_allotment_date = ?, date_of_admission = ?,
          candidate_name = ?, gender = ?, neet_roll_no = ?, neet_marks = ?, neet_communal_rank = ?, neet_state_rank = ?,
          dme_merit_no = ?, category = ?, is_local = ?, date_of_birth = ?, age_as_on_cutoff = ?, allotment_in = ?,
          allotted_category = ?, student_mobile = ?, student_pan = ?, student_aadhar = ?, student_email = ?,
          student_type = ?, mother_tongue = ?, identification_mark_1 = ?, identification_mark_2 = ?,
          father_name = ?, father_mobile = ?, father_email = ?, father_occupation = ?,
          mother_name = ?, mother_mobile = ?, mother_email = ?, landline_no = ?,
          address_street = ?, address_place = ?, address_district = ?, address_pincode = ?, address_state = ?,
          local_guardian_name = ?, local_guardian_mobile = ?, qualifying_exam_board = ?,
          bond1_submitted = ?, bond1_file_url = ?, bond2_submitted = ?, bond2_file_url = ?,
          bond3_submitted = ?, bond3_file_url = ?, bond4_submitted = ?, bond4_file_url = ?,
          bond5_submitted = ?, bond5_file_url = ?,
          ia_parent_undertaking_agreed = ?, ia_parent_name = ?, ia_parent_mobile = ?, ia_parent_relation = ?,
          ia_parent_signature_url = ?, ia_parent_date = ?,
          annexure1_undertaking_agreed = ?, annexure1_student_name = ?, annexure1_student_signature_url = ?,
          annexure1_parent_name = ?, annexure1_parent_signature_url = ?,
          course_undertaking_agreed = ?, course_undertaking_date = ?, course_candidate_name = ?, course_candidate_signature_url = ?,
          course_parent_relation = ?, course_parent_name = ?, course_parent_signature_url = ?, course_parent_date = ?,
          dress_code_agreed = ?, dress_code_date = ?, dress_code_candidate_name = ?, dress_code_candidate_signature_url = ?,
          dress_code_parent_relation = ?, dress_code_parent_name = ?, dress_code_parent_signature_url = ?, dress_code_parent_date = ?,
          rules_declaration_agreed = ?, rules_declaration_date = ?, rules_student_name = ?, rules_student_signature_url = ?,
          rules_parent_name = ?, rules_parent_signature_url = ?,
          candidate_declaration_agreed = ?, candidate_decl_place = ?, candidate_decl_date = ?, candidate_decl_name = ?, candidate_decl_signature_url = ?,
          parent_declaration_agreed = ?, parent_decl_place = ?, parent_decl_date = ?, parent_decl_name = ?, parent_decl_relation = ?, parent_decl_signature_url = ?
        WHERE id = ?
      `);

      updateStmt.run(
        body.roll_no || '', body.candidate_photo_url || '', now,
        body.mode_of_admission || '', body.admission_no || '', body.allotted_quota || '', body.dme_allotment_date || '', body.date_of_admission || '',
        body.candidate_name || '', body.gender || '', body.neet_roll_no || '', body.neet_marks ? Number(body.neet_marks) : null, body.neet_communal_rank || '', body.neet_state_rank || '',
        body.dme_merit_no || '', body.category || '', body.is_local || '', body.date_of_birth || '', body.age_as_on_cutoff ? Number(body.age_as_on_cutoff) : null, body.allotment_in || '',
        body.allotted_category || '', body.student_mobile || '', body.student_pan || '', body.student_aadhar || '', body.student_email || '',
        body.student_type || '', body.mother_tongue || '', body.identification_mark_1 || '', body.identification_mark_2 || '',
        body.father_name || '', body.father_mobile || '', body.father_email || '', body.father_occupation || '',
        body.mother_name || '', body.mother_mobile || '', body.mother_email || '', body.landline_no || '',
        body.address_street || '', body.address_place || '', body.address_district || '', body.address_pincode || '', body.address_state || '',
        body.local_guardian_name || '', body.local_guardian_mobile || '', body.qualifying_exam_board || '',
        body.bond1_submitted || 'NO', body.bond1_file_url || '', body.bond2_submitted || 'NO', body.bond2_file_url || '',
        body.bond3_submitted || 'NO', body.bond3_file_url || '', body.bond4_submitted || 'NO', body.bond4_file_url || '',
        body.bond5_submitted || 'NO', body.bond5_file_url || '',
        body.ia_parent_undertaking_agreed ? 1 : 0, body.ia_parent_name || '', body.ia_parent_mobile || '', body.ia_parent_relation || '',
        body.ia_parent_signature_url || '', body.ia_parent_date || '',
        body.annexure1_undertaking_agreed ? 1 : 0, body.annexure1_student_name || '', body.annexure1_student_signature_url || '',
        body.annexure1_parent_name || '', body.annexure1_parent_signature_url || '',
        body.course_undertaking_agreed ? 1 : 0, body.course_undertaking_date || '', body.course_candidate_name || '', body.course_candidate_signature_url || '',
        body.course_parent_relation || '', body.course_parent_name || '', body.course_parent_signature_url || '', body.course_parent_date || '',
        body.dress_code_agreed ? 1 : 0, body.dress_code_date || '', body.dress_code_candidate_name || '', body.dress_code_candidate_signature_url || '',
        body.dress_code_parent_relation || '', body.dress_code_parent_name || '', body.dress_code_parent_signature_url || '', body.dress_code_parent_date || '',
        body.rules_declaration_agreed ? 1 : 0, body.rules_declaration_date || '', body.rules_student_name || '', body.rules_student_signature_url || '',
        body.rules_parent_name || '', body.rules_parent_signature_url || '',
        body.candidate_declaration_agreed ? 1 : 0, body.candidate_decl_place || '', body.candidate_decl_date || '', body.candidate_decl_name || '', body.candidate_decl_signature_url || '',
        body.parent_declaration_agreed ? 1 : 0, body.parent_decl_place || '', body.parent_decl_date || '', body.parent_decl_name || '', body.parent_decl_relation || '', body.parent_decl_signature_url || '',
        appRecord.id
      );

      saveChildRecords(appRecord.id, body.marks, body.ia_subjects, body.documents);

      return res.json({
        success: true,
        message: 'Draft saved successfully.',
        application_no: appRecord.application_no,
        id: appRecord.id
      });
    } else {
      // Create new draft
      const applicationNo = generateApplicationNo();
      const insertStmt = db.prepare(`
        INSERT INTO applications (
          application_no, roll_no, candidate_photo_url, status, created_at, updated_at,
          mode_of_admission, admission_no, allotted_quota, dme_allotment_date, date_of_admission,
          candidate_name, gender, neet_roll_no, neet_marks, neet_communal_rank, neet_state_rank,
          dme_merit_no, category, is_local, date_of_birth, age_as_on_cutoff, allotment_in,
          allotted_category, student_mobile, student_pan, student_aadhar, student_email,
          student_type, mother_tongue, identification_mark_1, identification_mark_2,
          father_name, father_mobile, father_email, father_occupation,
          mother_name, mother_mobile, mother_email, landline_no,
          address_street, address_place, address_district, address_pincode, address_state,
          local_guardian_name, local_guardian_mobile, qualifying_exam_board,
          bond1_submitted, bond1_file_url, bond2_submitted, bond2_file_url,
          bond3_submitted, bond3_file_url, bond4_submitted, bond4_file_url,
          bond5_submitted, bond5_file_url,
          ia_parent_undertaking_agreed, ia_parent_name, ia_parent_mobile, ia_parent_relation,
          ia_parent_signature_url, ia_parent_date,
          annexure1_undertaking_agreed, annexure1_student_name, annexure1_student_signature_url,
          annexure1_parent_name, annexure1_parent_signature_url,
          course_undertaking_agreed, course_undertaking_date, course_candidate_name, course_candidate_signature_url,
          course_parent_relation, course_parent_name, course_parent_signature_url, course_parent_date,
          dress_code_agreed, dress_code_date, dress_code_candidate_name, dress_code_candidate_signature_url,
          dress_code_parent_relation, dress_code_parent_name, dress_code_parent_signature_url, dress_code_parent_date,
          rules_declaration_agreed, rules_declaration_date, rules_student_name, rules_student_signature_url,
          rules_parent_name, rules_parent_signature_url,
          candidate_declaration_agreed, candidate_decl_place, candidate_decl_date, candidate_decl_name, candidate_decl_signature_url,
          parent_declaration_agreed, parent_decl_place, parent_decl_date, parent_decl_name, parent_decl_relation, parent_decl_signature_url
        ) VALUES (
          ?, ?, ?, 'draft', ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?,
          ?, ?, ?, ?,
          ?, ?,
          ?, ?, ?,
          ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?
        )
      `);

      const result = insertStmt.run(
        applicationNo, body.roll_no || '', body.candidate_photo_url || '', now, now,
        body.mode_of_admission || '', body.admission_no || '', body.allotted_quota || '', body.dme_allotment_date || '', body.date_of_admission || '',
        body.candidate_name || '', body.gender || '', body.neet_roll_no || '', body.neet_marks ? Number(body.neet_marks) : null, body.neet_communal_rank || '', body.neet_state_rank || '',
        body.dme_merit_no || '', body.category || '', body.is_local || '', body.date_of_birth || '', body.age_as_on_cutoff ? Number(body.age_as_on_cutoff) : null, body.allotment_in || '',
        body.allotted_category || '', body.student_mobile || '', body.student_pan || '', body.student_aadhar || '', body.student_email || '',
        body.student_type || '', body.mother_tongue || '', body.identification_mark_1 || '', body.identification_mark_2 || '',
        body.father_name || '', body.father_mobile || '', body.father_email || '', body.father_occupation || '',
        body.mother_name || '', body.mother_mobile || '', body.mother_email || '', body.landline_no || '',
        body.address_street || '', body.address_place || '', body.address_district || '', body.address_pincode || '', body.address_state || '',
        body.local_guardian_name || '', body.local_guardian_mobile || '', body.qualifying_exam_board || '',
        body.bond1_submitted || 'NO', body.bond1_file_url || '', body.bond2_submitted || 'NO', body.bond2_file_url || '',
        body.bond3_submitted || 'NO', body.bond3_file_url || '', body.bond4_submitted || 'NO', body.bond4_file_url || '',
        body.bond5_submitted || 'NO', body.bond5_file_url || '',
        body.ia_parent_undertaking_agreed ? 1 : 0, body.ia_parent_name || '', body.ia_parent_mobile || '', body.ia_parent_relation || '',
        body.ia_parent_signature_url || '', body.ia_parent_date || '',
        body.annexure1_undertaking_agreed ? 1 : 0, body.annexure1_student_name || '', body.annexure1_student_signature_url || '',
        body.annexure1_parent_name || '', body.annexure1_parent_signature_url || '',
        body.course_undertaking_agreed ? 1 : 0, body.course_undertaking_date || '', body.course_candidate_name || '', body.course_candidate_signature_url || '',
        body.course_parent_relation || '', body.course_parent_name || '', body.course_parent_signature_url || '', body.course_parent_date || '',
        body.dress_code_agreed ? 1 : 0, body.dress_code_date || '', body.dress_code_candidate_name || '', body.dress_code_candidate_signature_url || '',
        body.dress_code_parent_relation || '', body.dress_code_parent_name || '', body.dress_code_parent_signature_url || '', body.dress_code_parent_date || '',
        body.rules_declaration_agreed ? 1 : 0, body.rules_declaration_date || '', body.rules_student_name || '', body.rules_student_signature_url || '',
        body.rules_parent_name || '', body.rules_parent_signature_url || '',
        body.candidate_declaration_agreed ? 1 : 0, body.candidate_decl_place || '', body.candidate_decl_date || '', body.candidate_decl_name || '', body.candidate_decl_signature_url || '',
        body.parent_declaration_agreed ? 1 : 0, body.parent_decl_place || '', body.parent_decl_date || '', body.parent_decl_name || '', body.parent_decl_relation || '', body.parent_decl_signature_url || ''
      );

      saveChildRecords(result.lastInsertRowid, body.marks, body.ia_subjects, body.documents);

      return res.status(201).json({
        success: true,
        message: 'New draft created successfully.',
        application_no: applicationNo,
        id: Number(result.lastInsertRowid)
      });
    }
  } catch (err) {
    console.error('Error in /api/applications/draft:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// 8. Submit Final Application
app.post('/api/applications', (req, res) => {
  try {
    const body = req.body;
    const errors = validateApplication(body, false);
    if (errors.length > 0) {
      return res.status(400).json({ success: false, errors });
    }

    // Check duplicate submission by NEET Roll No
    if (body.neet_roll_no) {
      const duplicate = db.prepare(`
        SELECT id, application_no FROM applications 
        WHERE neet_roll_no = ? AND status IN ('submitted', 'verified', 'approved') AND application_no != ?
      `).get(body.neet_roll_no, body.application_no || '');

      if (duplicate) {
        return res.status(409).json({
          success: false,
          error: `An application (${duplicate.application_no}) has already been submitted with NEET Roll No: ${body.neet_roll_no}. Duplicate submissions are prevented.`
        });
      }
    }

    const now = new Date().toISOString();
    let appId = null;
    let applicationNo = body.application_no;

    if (applicationNo) {
      const existing = db.prepare('SELECT id FROM applications WHERE application_no = ?').get(applicationNo);
      if (existing) {
        appId = existing.id;
      }
    }

    if (!applicationNo || !appId) {
      applicationNo = generateApplicationNo();
    }

    if (appId) {
      // Update existing record and set status to 'submitted'
      const updateStmt = db.prepare(`
        UPDATE applications SET
          status = 'submitted', submission_date = ?, updated_at = ?,
          roll_no = ?, candidate_photo_url = ?,
          mode_of_admission = ?, admission_no = ?, allotted_quota = ?, dme_allotment_date = ?, date_of_admission = ?,
          candidate_name = ?, gender = ?, neet_roll_no = ?, neet_marks = ?, neet_communal_rank = ?, neet_state_rank = ?,
          dme_merit_no = ?, category = ?, is_local = ?, date_of_birth = ?, age_as_on_cutoff = ?, allotment_in = ?,
          allotted_category = ?, student_mobile = ?, student_pan = ?, student_aadhar = ?, student_email = ?,
          student_type = ?, mother_tongue = ?, identification_mark_1 = ?, identification_mark_2 = ?,
          father_name = ?, father_mobile = ?, father_email = ?, father_occupation = ?,
          mother_name = ?, mother_mobile = ?, mother_email = ?, landline_no = ?,
          address_street = ?, address_place = ?, address_district = ?, address_pincode = ?, address_state = ?,
          local_guardian_name = ?, local_guardian_mobile = ?, qualifying_exam_board = ?,
          bond1_submitted = ?, bond1_file_url = ?, bond2_submitted = ?, bond2_file_url = ?,
          bond3_submitted = ?, bond3_file_url = ?, bond4_submitted = ?, bond4_file_url = ?,
          bond5_submitted = ?, bond5_file_url = ?,
          ia_parent_undertaking_agreed = ?, ia_parent_name = ?, ia_parent_mobile = ?, ia_parent_relation = ?,
          ia_parent_signature_url = ?, ia_parent_date = ?,
          annexure1_undertaking_agreed = ?, annexure1_student_name = ?, annexure1_student_signature_url = ?,
          annexure1_parent_name = ?, annexure1_parent_signature_url = ?,
          course_undertaking_agreed = ?, course_undertaking_date = ?, course_candidate_name = ?, course_candidate_signature_url = ?,
          course_parent_relation = ?, course_parent_name = ?, course_parent_signature_url = ?, course_parent_date = ?,
          dress_code_agreed = ?, dress_code_date = ?, dress_code_candidate_name = ?, dress_code_candidate_signature_url = ?,
          dress_code_parent_relation = ?, dress_code_parent_name = ?, dress_code_parent_signature_url = ?, dress_code_parent_date = ?,
          rules_declaration_agreed = ?, rules_declaration_date = ?, rules_student_name = ?, rules_student_signature_url = ?,
          rules_parent_name = ?, rules_parent_signature_url = ?,
          candidate_declaration_agreed = ?, candidate_decl_place = ?, candidate_decl_date = ?, candidate_decl_name = ?, candidate_decl_signature_url = ?,
          parent_declaration_agreed = ?, parent_decl_place = ?, parent_decl_date = ?, parent_decl_name = ?, parent_decl_relation = ?, parent_decl_signature_url = ?
        WHERE id = ?
      `);

      updateStmt.run(
        now, now,
        body.roll_no || '', body.candidate_photo_url || '',
        body.mode_of_admission || '', body.admission_no || '', body.allotted_quota || '', body.dme_allotment_date || '', body.date_of_admission || '',
        body.candidate_name || '', body.gender || '', body.neet_roll_no || '', body.neet_marks ? Number(body.neet_marks) : null, body.neet_communal_rank || '', body.neet_state_rank || '',
        body.dme_merit_no || '', body.category || '', body.is_local || '', body.date_of_birth || '', body.age_as_on_cutoff ? Number(body.age_as_on_cutoff) : null, body.allotment_in || '',
        body.allotted_category || '', body.student_mobile || '', body.student_pan || '', body.student_aadhar || '', body.student_email || '',
        body.student_type || '', body.mother_tongue || '', body.identification_mark_1 || '', body.identification_mark_2 || '',
        body.father_name || '', body.father_mobile || '', body.father_email || '', body.father_occupation || '',
        body.mother_name || '', body.mother_mobile || '', body.mother_email || '', body.landline_no || '',
        body.address_street || '', body.address_place || '', body.address_district || '', body.address_pincode || '', body.address_state || '',
        body.local_guardian_name || '', body.local_guardian_mobile || '', body.qualifying_exam_board || '',
        body.bond1_submitted || 'NO', body.bond1_file_url || '', body.bond2_submitted || 'NO', body.bond2_file_url || '',
        body.bond3_submitted || 'NO', body.bond3_file_url || '', body.bond4_submitted || 'NO', body.bond4_file_url || '',
        body.bond5_submitted || 'NO', body.bond5_file_url || '',
        body.ia_parent_undertaking_agreed ? 1 : 0, body.ia_parent_name || '', body.ia_parent_mobile || '', body.ia_parent_relation || '',
        body.ia_parent_signature_url || '', body.ia_parent_date || '',
        body.annexure1_undertaking_agreed ? 1 : 0, body.annexure1_student_name || '', body.annexure1_student_signature_url || '',
        body.annexure1_parent_name || '', body.annexure1_parent_signature_url || '',
        body.course_undertaking_agreed ? 1 : 0, body.course_undertaking_date || '', body.course_candidate_name || '', body.course_candidate_signature_url || '',
        body.course_parent_relation || '', body.course_parent_name || '', body.course_parent_signature_url || '', body.course_parent_date || '',
        body.dress_code_agreed ? 1 : 0, body.dress_code_date || '', body.dress_code_candidate_name || '', body.dress_code_candidate_signature_url || '',
        body.dress_code_parent_relation || '', body.dress_code_parent_name || '', body.dress_code_parent_signature_url || '', body.dress_code_parent_date || '',
        body.rules_declaration_agreed ? 1 : 0, body.rules_declaration_date || '', body.rules_student_name || '', body.rules_student_signature_url || '',
        body.rules_parent_name || '', body.rules_parent_signature_url || '',
        body.candidate_declaration_agreed ? 1 : 0, body.candidate_decl_place || '', body.candidate_decl_date || '', body.candidate_decl_name || '', body.candidate_decl_signature_url || '',
        body.parent_declaration_agreed ? 1 : 0, body.parent_decl_place || '', body.parent_decl_date || '', body.parent_decl_name || '', body.parent_decl_relation || '', body.parent_decl_signature_url || '',
        appId
      );
    } else {
      // Insert new submitted record
      const insertStmt = db.prepare(`
        INSERT INTO applications (
          application_no, roll_no, candidate_photo_url, status, submission_date, created_at, updated_at,
          mode_of_admission, admission_no, allotted_quota, dme_allotment_date, date_of_admission,
          candidate_name, gender, neet_roll_no, neet_marks, neet_communal_rank, neet_state_rank,
          dme_merit_no, category, is_local, date_of_birth, age_as_on_cutoff, allotment_in,
          allotted_category, student_mobile, student_pan, student_aadhar, student_email,
          student_type, mother_tongue, identification_mark_1, identification_mark_2,
          father_name, father_mobile, father_email, father_occupation,
          mother_name, mother_mobile, mother_email, landline_no,
          address_street, address_place, address_district, address_pincode, address_state,
          local_guardian_name, local_guardian_mobile, qualifying_exam_board,
          bond1_submitted, bond1_file_url, bond2_submitted, bond2_file_url,
          bond3_submitted, bond3_file_url, bond4_submitted, bond4_file_url,
          bond5_submitted, bond5_file_url,
          ia_parent_undertaking_agreed, ia_parent_name, ia_parent_mobile, ia_parent_relation,
          ia_parent_signature_url, ia_parent_date,
          annexure1_undertaking_agreed, annexure1_student_name, annexure1_student_signature_url,
          annexure1_parent_name, annexure1_parent_signature_url,
          course_undertaking_agreed, course_undertaking_date, course_candidate_name, course_candidate_signature_url,
          course_parent_relation, course_parent_name, course_parent_signature_url, course_parent_date,
          dress_code_agreed, dress_code_date, dress_code_candidate_name, dress_code_candidate_signature_url,
          dress_code_parent_relation, dress_code_parent_name, dress_code_parent_signature_url, dress_code_parent_date,
          rules_declaration_agreed, rules_declaration_date, rules_student_name, rules_student_signature_url,
          rules_parent_name, rules_parent_signature_url,
          candidate_declaration_agreed, candidate_decl_place, candidate_decl_date, candidate_decl_name, candidate_decl_signature_url,
          parent_declaration_agreed, parent_decl_place, parent_decl_date, parent_decl_name, parent_decl_relation, parent_decl_signature_url
        ) VALUES (
          ?, ?, ?, 'submitted', ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?,
          ?, ?, ?, ?,
          ?, ?,
          ?, ?, ?,
          ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?
        )
      `);

      const result = insertStmt.run(
        applicationNo, body.roll_no || '', body.candidate_photo_url || '', now, now, now,
        body.mode_of_admission || '', body.admission_no || '', body.allotted_quota || '', body.dme_allotment_date || '', body.date_of_admission || '',
        body.candidate_name || '', body.gender || '', body.neet_roll_no || '', body.neet_marks ? Number(body.neet_marks) : null, body.neet_communal_rank || '', body.neet_state_rank || '',
        body.dme_merit_no || '', body.category || '', body.is_local || '', body.date_of_birth || '', body.age_as_on_cutoff ? Number(body.age_as_on_cutoff) : null, body.allotment_in || '',
        body.allotted_category || '', body.student_mobile || '', body.student_pan || '', body.student_aadhar || '', body.student_email || '',
        body.student_type || '', body.mother_tongue || '', body.identification_mark_1 || '', body.identification_mark_2 || '',
        body.father_name || '', body.father_mobile || '', body.father_email || '', body.father_occupation || '',
        body.mother_name || '', body.mother_mobile || '', body.mother_email || '', body.landline_no || '',
        body.address_street || '', body.address_place || '', body.address_district || '', body.address_pincode || '', body.address_state || '',
        body.local_guardian_name || '', body.local_guardian_mobile || '', body.qualifying_exam_board || '',
        body.bond1_submitted || 'NO', body.bond1_file_url || '', body.bond2_submitted || 'NO', body.bond2_file_url || '',
        body.bond3_submitted || 'NO', body.bond3_file_url || '', body.bond4_submitted || 'NO', body.bond4_file_url || '',
        body.bond5_submitted || 'NO', body.bond5_file_url || '',
        body.ia_parent_undertaking_agreed ? 1 : 0, body.ia_parent_name || '', body.ia_parent_mobile || '', body.ia_parent_relation || '',
        body.ia_parent_signature_url || '', body.ia_parent_date || '',
        body.annexure1_undertaking_agreed ? 1 : 0, body.annexure1_student_name || '', body.annexure1_student_signature_url || '',
        body.annexure1_parent_name || '', body.annexure1_parent_signature_url || '',
        body.course_undertaking_agreed ? 1 : 0, body.course_undertaking_date || '', body.course_candidate_name || '', body.course_candidate_signature_url || '',
        body.course_parent_relation || '', body.course_parent_name || '', body.course_parent_signature_url || '', body.course_parent_date || '',
        body.dress_code_agreed ? 1 : 0, body.dress_code_date || '', body.dress_code_candidate_name || '', body.dress_code_candidate_signature_url || '',
        body.dress_code_parent_relation || '', body.dress_code_parent_name || '', body.dress_code_parent_signature_url || '', body.dress_code_parent_date || '',
        body.rules_declaration_agreed ? 1 : 0, body.rules_declaration_date || '', body.rules_student_name || '', body.rules_student_signature_url || '',
        body.rules_parent_name || '', body.rules_parent_signature_url || '',
        body.candidate_declaration_agreed ? 1 : 0, body.candidate_decl_place || '', body.candidate_decl_date || '', body.candidate_decl_name || '', body.candidate_decl_signature_url || '',
        body.parent_declaration_agreed ? 1 : 0, body.parent_decl_place || '', body.parent_decl_date || '', body.parent_decl_name || '', body.parent_decl_relation || '', body.parent_decl_signature_url || ''
      );
      appId = Number(result.lastInsertRowid);
    }

    saveChildRecords(appId, body.marks, body.ia_subjects, body.documents);

    return res.status(201).json({
      success: true,
      message: 'Application submitted successfully! Your submission has been securely recorded.',
      application_no: applicationNo,
      id: appId,
      submission_date: now
    });
  } catch (err) {
    console.error('Error in /api/applications:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// 9. Office Use Verification Endpoint (Admin Officer / Dean only)
app.post('/api/applications/:id/verify', requireAdmin, (req, res) => {
  try {
    const { id } = req.params;
    const {
      admission_no,
      office_verified_by,
      office_verification_status,
      office_verification_remarks,
      dean_approval_status,
      dean_remarks,
      status
    } = req.body;

    const existing = db.prepare('SELECT id FROM applications WHERE id = ?').get(id);
    if (!existing) {
      return res.status(404).json({ success: false, error: 'Application not found' });
    }

    const now = new Date().toISOString();
    const updateStmt = db.prepare(`
      UPDATE applications SET
        admission_no = COALESCE(?, admission_no),
        office_verified_by = ?,
        office_verification_status = ?,
        office_verification_remarks = ?,
        office_verification_date = ?,
        dean_approval_status = ?,
        dean_remarks = ?,
        dean_approval_date = ?,
        status = COALESCE(?, status),
        updated_at = ?
      WHERE id = ?
    `);

    updateStmt.run(
      admission_no || null,
      office_verified_by || 'Administrative Officer (College)',
      office_verification_status || 'Verified',
      office_verification_remarks || '',
      now,
      dean_approval_status || 'Approved',
      dean_remarks || '',
      now,
      status || 'verified',
      now,
      id
    );

    res.json({
      success: true,
      message: 'Office verification and Dean review updated successfully.',
      id
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 10. Pre-Registration, Verification & Auth Endpoints
function normalizePhone(val) {
  return String(val || '').replace(/\D/g, '').slice(-10);
}

function normalizeEmail(val) {
  return String(val || '').trim().toLowerCase();
}

function hashPassword(password) {
  if (!password) return '';
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, storedHash) {
  if (!password || !storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derived = crypto.scryptSync(String(password), salt, 64);
  if (keyBuf.length !== derived.length) return false;
  return crypto.timingSafeEqual(keyBuf, derived);
}

function generateOtpCode() {
  return String(crypto.randomInt(100000, 999999));
}

async function deliverOtpEmail(toEmail, otpCode, purpose) {
  const smtpUser = process.env.SMTP_USER;
  const smtpPass = process.env.SMTP_PASS;
  if (!smtpUser || !smtpPass) {
    const err = new Error('Email verification is not configured yet. Please set SMTP_USER and SMTP_PASS in .env.');
    err.status = 503;
    throw err;
  }

  const smtpPort = Number(process.env.SMTP_PORT) || 587;
  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: smtpPort,
    secure: smtpPort === 465,
    auth: {
      user: smtpUser,
      pass: smtpPass
    }
  });

  const subjectMap = {
    verify_email: 'RMC MBBS Admissions – Email Verification OTP',
    login: 'RMC MBBS Admissions – Student Login OTP',
    reset_password: 'RMC MBBS Admissions – Password Reset OTP'
  };

  await transporter.sendMail({
    from: process.env.SMTP_FROM || `"RMC Admissions" <${smtpUser}>`,
    to: toEmail,
    subject: subjectMap[purpose] || 'RMC MBBS Admissions – Verification OTP',
    text: `Your 6-digit verification code for Rajalakshmi Medical College Hospital & Research Institute MBBS Admissions is: ${otpCode}. This code is valid for 10 minutes.`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 10px; overflow: hidden;">
        <div style="background: #0F4475; color: #ffffff; padding: 18px 24px;">
          <h2 style="margin: 0; font-size: 16px;">Rajalakshmi Medical College Hospital &amp; Research Institute</h2>
          <p style="margin: 4px 0 0; font-size: 12px; color: #ffd2b9;">MBBS Admissions 2026–27</p>
        </div>
        <div style="padding: 24px; color: #1c2733;">
          <p style="font-size: 14px; margin-top: 0;">Your 6-digit verification code is:</p>
          <div style="font-size: 28px; font-weight: bold; letter-spacing: 6px; color: #0F4475; background: #f3f7fc; padding: 14px; text-align: center; border-radius: 8px; border: 1px solid #c4d6e7;">
            ${otpCode}
          </div>
          <p style="font-size: 12px; color: #566271; margin-top: 16px;">This code is valid for 10 minutes. Do not share it with anyone.</p>
        </div>
      </div>
    `
  });
}

async function deliverOtpSms(toPhone, otpCode) {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_PHONE_NUMBER;
  if (!sid || !token || !from) {
    const err = new Error('SMS OTP is not configured. Please use your Email ID or configure Twilio credentials in .env.');
    err.status = 503;
    throw err;
  }

  const formattedTo = toPhone.startsWith('+') ? toPhone : `+91${toPhone}`;
  const body = new URLSearchParams({
    To: formattedTo,
    From: from,
    Body: `Your RMC MBBS Admissions verification OTP is ${otpCode}. Valid for 10 minutes.`
  });

  const auth = Buffer.from(`${sid}:${token}`).toString('base64');
  const resp = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: body.toString()
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Failed to send SMS OTP: ${errText}`);
  }
}

function normalizeOtpTarget(target, channel) {
  if (channel === 'mobile') return normalizePhone(target);
  if (channel === 'email') return normalizeEmail(target);
  const raw = String(target || '').trim();
  return raw.includes('@') ? normalizeEmail(raw) : normalizePhone(raw);
}

function findRegistrationByIdentifier(identifier) {
  const raw = String(identifier || '').trim();
  if (!raw) return null;
  if (raw.includes('@')) {
    const email = normalizeEmail(raw);
    return db.prepare('SELECT * FROM pre_registrations WHERE LOWER(TRIM(student_email)) = ? ORDER BY id DESC').get(email) || null;
  }
  const phone = normalizePhone(raw);
  if (phone.length === 10) {
    const rows = db.prepare('SELECT * FROM pre_registrations ORDER BY id DESC').all();
    return rows.find(r =>
      normalizePhone(r.student_number) === phone ||
      normalizePhone(r.father_number) === phone ||
      normalizePhone(r.mother_number) === phone
    ) || null;
  }
  return null;
}

// Send OTP (Email/Mobile verification, Login via OTP, or Forgot Password)
app.post('/api/auth/send-otp', async (req, res) => {
  try {
    const { target, channel, purpose = 'login' } = req.body;
    const detectedChannel = channel || (String(target || '').includes('@') ? 'email' : 'mobile');
    const cleanTarget = normalizeOtpTarget(target, detectedChannel);

    if (detectedChannel === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanTarget)) {
      return res.status(400).json({ success: false, error: 'Please enter a valid Email ID.' });
    }
    if (detectedChannel === 'mobile' && cleanTarget.length !== 10) {
      return res.status(400).json({ success: false, error: 'Please enter a valid 10-digit Mobile Number.' });
    }

    if (purpose === 'login' || purpose === 'reset_password') {
      const reg = findRegistrationByIdentifier(cleanTarget);
      if (!reg) {
        return res.status(404).json({
          success: false,
          error: purpose === 'reset_password'
            ? 'No student registration found with this Email ID.'
            : 'No student registration found with this Mobile No. / Email ID.'
        });
      }
    }

    const otpCode = generateOtpCode();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 10 * 60 * 1000).toISOString();

    if (detectedChannel === 'email') {
      await deliverOtpEmail(cleanTarget, otpCode, purpose);
    } else {
      await deliverOtpSms(cleanTarget, otpCode);
    }

    db.prepare(`
      INSERT INTO otp_verifications (target, channel, otp_code, purpose, expires_at, verified, created_at)
      VALUES (?, ?, ?, ?, ?, 0, ?)
    `).run(cleanTarget, detectedChannel, otpCode, purpose, expiresAt, now.toISOString());

    res.json({
      success: true,
      message: `6-digit OTP sent to your ${detectedChannel === 'email' ? 'Email ID' : 'Mobile Number'}. Please check your inbox.`,
      channel: detectedChannel
    });
  } catch (err) {
    res.status(err.status || 500).json({ success: false, error: err.message });
  }
});

// Verify OTP (Registration Email / Mobile verification)
app.post('/api/auth/verify-otp', (req, res) => {
  try {
    const { target, otp, channel, purpose } = req.body;
    const detectedChannel = channel || (String(target || '').includes('@') ? 'email' : 'mobile');
    const cleanTarget = normalizeOtpTarget(target, detectedChannel);
    const cleanOtp = String(otp || '').trim();

    if (!cleanTarget || cleanOtp.length !== 6) {
      return res.status(400).json({ success: false, error: 'Please enter a valid 6-digit OTP.' });
    }

    let query = 'SELECT * FROM otp_verifications WHERE target = ? AND otp_code = ?';
    const params = [cleanTarget, cleanOtp];
    if (purpose) {
      query += ' AND purpose = ?';
      params.push(purpose);
    }
    query += ' ORDER BY id DESC LIMIT 1';

    const record = db.prepare(query).get(...params);
    if (!record) {
      return res.status(400).json({ success: false, error: 'Invalid OTP code. Please check and try again.' });
    }
    if (new Date(record.expires_at) < new Date()) {
      return res.status(400).json({ success: false, error: 'OTP has expired. Please request a new OTP.' });
    }

    db.prepare('UPDATE otp_verifications SET verified = 1 WHERE id = ?').run(record.id);

    // If a pre_registration already exists, mark it verified too
    if (detectedChannel === 'email') {
      db.prepare('UPDATE pre_registrations SET email_verified = 1 WHERE LOWER(TRIM(student_email)) = ?').run(cleanTarget);
    } else if (detectedChannel === 'mobile') {
      db.prepare('UPDATE pre_registrations SET mobile_verified = 1 WHERE father_number = ? OR mother_number = ?').run(cleanTarget, cleanTarget);
    }

    res.json({ success: true, verified: true, channel: detectedChannel });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Forgot Password - Send Reset OTP
app.post('/api/auth/forgot-password', async (req, res) => {
  try {
    const cleanEmail = normalizeEmail(req.body.email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ success: false, error: 'Please enter a valid registered Email ID.' });
    }

    const reg = db.prepare('SELECT id, student_name FROM pre_registrations WHERE LOWER(TRIM(student_email)) = ? ORDER BY id DESC').get(cleanEmail);
    if (!reg) {
      return res.status(404).json({ success: false, error: 'No student account found with this Email ID.' });
    }

    const otpCode = generateOtpCode();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 10 * 60 * 1000).toISOString();

    await deliverOtpEmail(cleanEmail, otpCode, 'reset_password');

    db.prepare(`
      INSERT INTO otp_verifications (target, channel, otp_code, purpose, expires_at, verified, created_at)
      VALUES (?, 'email', ?, 'reset_password', ?, 0, ?)
    `).run(cleanEmail, otpCode, expiresAt, now.toISOString());

    res.json({
      success: true,
      message: 'Password reset OTP sent to your registered Email ID. Please check your inbox.'
    });
  } catch (err) {
    res.status(err.status || 500).json({ success: false, error: err.message });
  }
});

// Reset Password with OTP
app.post('/api/auth/reset-password', (req, res) => {
  try {
    const cleanEmail = normalizeEmail(req.body.email);
    const cleanOtp = String(req.body.otp || '').trim();
    const newPassword = String(req.body.new_password || '');

    if (!cleanEmail || cleanOtp.length !== 6) {
      return res.status(400).json({ success: false, error: 'Valid Email ID and 6-digit OTP are required.' });
    }
    if (newPassword.length < 4) {
      return res.status(400).json({ success: false, error: 'New password must be at least 4 characters.' });
    }

    const record = db.prepare(`
      SELECT * FROM otp_verifications
      WHERE target = ? AND otp_code = ? AND purpose = 'reset_password'
      ORDER BY id DESC LIMIT 1
    `).get(cleanEmail, cleanOtp);

    if (!record) {
      return res.status(400).json({ success: false, error: 'Invalid reset OTP.' });
    }
    if (new Date(record.expires_at) < new Date()) {
      return res.status(400).json({ success: false, error: 'Reset OTP has expired. Please request a new one.' });
    }

    const passwordHash = hashPassword(newPassword);
    const now = new Date().toISOString();
    db.prepare('UPDATE otp_verifications SET verified = 1 WHERE id = ?').run(record.id);
    db.prepare('UPDATE pre_registrations SET password_hash = ?, email_verified = 1, updated_at = ? WHERE LOWER(TRIM(student_email)) = ?')
      .run(passwordHash, now, cleanEmail);

    res.json({ success: true, message: 'Password updated successfully. You can now log in.' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Submit basic details (Student)
app.post('/api/pre-registrations', (req, res) => {
  try {
    const {
      student_name,
      student_number,
      student_email,
      password,
      father_name,
      mother_name,
      father_number,
      mother_number,
      biology_mark_12th,
      neet_mark
    } = req.body;

    const errors = [];
    if (!student_name || !String(student_name).trim()) errors.push('Student Name is required.');
    if (!father_name || !String(father_name).trim()) errors.push("Father's Name is required.");
    if (!mother_name || !String(mother_name).trim()) errors.push("Mother's Name is required.");

    const cleanEmail = normalizeEmail(student_email);
    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      errors.push('Please enter a valid Student Email Address.');
    }

    const studentDigits = normalizePhone(student_number);
    const fatherDigits = normalizePhone(father_number);
    const motherDigits = normalizePhone(mother_number);
    if (student_number !== undefined && student_number !== '' && studentDigits.length !== 10) {
      errors.push('Valid 10-digit Student Mobile Number is required.');
    }
    if (fatherDigits.length !== 10) errors.push("Valid 10-digit Father's Number is required.");
    if (motherDigits.length !== 10) errors.push("Valid 10-digit Mother's Number is required.");

    const bioMark = Number(biology_mark_12th);
    if (biology_mark_12th === '' || biology_mark_12th === undefined || biology_mark_12th === null || isNaN(bioMark) || bioMark < 0 || bioMark > 200) {
      errors.push('12th Biology Mark must be a valid number between 0 and 200.');
    }

    const neetScore = Number(neet_mark);
    if (neet_mark === '' || neet_mark === undefined || neet_mark === null || isNaN(neetScore) || neetScore < 0 || neetScore > 720) {
      errors.push('NEET Mark must be a valid number between 0 and 720.');
    }

    if (errors.length > 0) {
      return res.status(400).json({ success: false, errors, error: errors[0] });
    }

    const emailVerifiedRow = cleanEmail
      ? db.prepare("SELECT id FROM otp_verifications WHERE target = ? AND channel = 'email' AND verified = 1 LIMIT 1").get(cleanEmail)
      : null;
    const mobileVerifiedRow = studentDigits.length === 10
      ? db.prepare("SELECT id FROM otp_verifications WHERE target = ? AND channel = 'mobile' AND verified = 1 LIMIT 1").get(studentDigits)
      : null;

    const passwordHash = password ? hashPassword(password) : '';
    const now = new Date().toISOString();
    const stmt = db.prepare(`
      INSERT INTO pre_registrations (
        student_name, student_number, student_email, password_hash, email_verified, mobile_verified,
        father_name, mother_name, father_number, mother_number,
        biology_mark_12th, neet_mark, status, remark, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', '', ?, ?)
    `);

    const info = stmt.run(
      String(student_name).trim(),
      studentDigits,
      cleanEmail,
      passwordHash,
      emailVerifiedRow ? 1 : 0,
      mobileVerifiedRow ? 1 : 0,
      String(father_name).trim(),
      String(mother_name).trim(),
      fatherDigits,
      motherDigits,
      bioMark,
      neetScore,
      now,
      now
    );

    const registration = db.prepare('SELECT id, student_name, student_number, student_email, email_verified, mobile_verified, father_name, mother_name, father_number, mother_number, biology_mark_12th, neet_mark, status, created_at, updated_at FROM pre_registrations WHERE id = ?').get(info.lastInsertRowid);
    res.status(201).json({ success: true, registration });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// List pre-registrations (Admin only)
app.get('/api/pre-registrations', requireAdmin, (req, res) => {
  try {
    const { search, status } = req.query;
    let query = 'SELECT * FROM pre_registrations WHERE 1=1';
    const params = [];

    if (status) {
      query += ' AND status = ?';
      params.push(status);
    }

    if (search) {
      const like = `%${search}%`;
      query += ' AND (student_name LIKE ? OR father_name LIKE ? OR mother_name LIKE ? OR father_number LIKE ? OR mother_number LIKE ?)';
      params.push(like, like, like, like, like);
    }

    query += ' ORDER BY id DESC';
    const registrations = db.prepare(query).all(...params);

    const total = db.prepare('SELECT COUNT(*) as count FROM pre_registrations').get().count;
    const pending = db.prepare("SELECT COUNT(*) as count FROM pre_registrations WHERE status = 'pending'").get().count;
    const proceed = db.prepare("SELECT COUNT(*) as count FROM pre_registrations WHERE status = 'proceed'").get().count;
    const rejected = db.prepare("SELECT COUNT(*) as count FROM pre_registrations WHERE status = 'rejected'").get().count;

    res.json({
      success: true,
      registrations,
      counts: { total, pending, proceed, rejected }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Check whether student login should be visible + optional individual status check
app.get('/api/pre-registrations/login-available', (req, res) => {
  try {
    const proceededCount = db.prepare("SELECT COUNT(*) as count FROM pre_registrations WHERE status = 'proceed'").get().count;
    let registration = null;

    if (req.query.id) {
      registration = db.prepare(
        'SELECT id, student_name, father_name, father_number, status, updated_at FROM pre_registrations WHERE id = ?'
      ).get(req.query.id) || null;
    }

    res.json({
      success: true,
      loginAvailable: proceededCount > 0,
      proceededCount,
      registration
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Admin decision: Proceed / Reject / Update Remark (Admin only)
app.patch('/api/pre-registrations/:id/decision', requireAdmin, (req, res) => {
  try {
    const id = Number(req.params.id);
    const {
      status,
      remark,
      admin_name,
      student_name,
      student_number,
      father_name,
      mother_name,
      father_number,
      mother_number,
      biology_mark_12th,
      neet_mark
    } = req.body;

    const allowedStatuses = ['pending', 'proceed', 'rejected'];
    let existing = db.prepare('SELECT * FROM pre_registrations WHERE id = ?').get(id);

    if (!existing) {
      // Fallback for ephemeral serverless instances (e.g. Vercel /tmp) where another container created the row
      if (student_name && father_number) {
        const now = new Date().toISOString();
        const nextStatus = allowedStatuses.includes(status) ? status : 'pending';
        db.prepare(`
          INSERT INTO pre_registrations (
            id, student_name, student_number, father_name, mother_name, father_number, mother_number,
            biology_mark_12th, neet_mark, status, remark, admin_name, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          id,
          String(student_name).trim(),
          normalizePhone(student_number),
          String(father_name || '').trim(),
          String(mother_name || '').trim(),
          normalizePhone(father_number),
          normalizePhone(mother_number),
          Number(biology_mark_12th || 0),
          Number(neet_mark || 0),
          nextStatus,
          String(remark || ''),
          String(admin_name || '').trim(),
          now,
          now
        );
        const created = db.prepare('SELECT * FROM pre_registrations WHERE id = ?').get(id);
        return res.json({ success: true, registration: created });
      }
      return res.status(404).json({ success: false, error: 'Student pre-registration record not found.' });
    }

    const nextStatus = status !== undefined ? status : existing.status;
    if (!allowedStatuses.includes(nextStatus)) {
      return res.status(400).json({ success: false, error: 'Invalid status value.' });
    }

    const nextRemark = remark !== undefined ? String(remark) : existing.remark;
    const nextAdminName = admin_name !== undefined ? String(admin_name).trim() : (existing.admin_name || '');
    const now = new Date().toISOString();

    db.prepare(`
      UPDATE pre_registrations
      SET status = ?, remark = ?, admin_name = ?, updated_at = ?
      WHERE id = ?
    `).run(nextStatus, nextRemark, nextAdminName, now, id);

    const updated = db.prepare('SELECT * FROM pre_registrations WHERE id = ?').get(id);
    res.json({ success: true, registration: updated });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Delete pre-registration record (Admin only)
app.delete('/api/pre-registrations/:id', requireAdmin, (req, res) => {
  try {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT id FROM pre_registrations WHERE id = ?').get(id);
    if (!existing) {
      return res.status(404).json({ success: false, error: 'Student pre-registration record not found.' });
    }
    db.prepare('DELETE FROM pre_registrations WHERE id = ?').run(id);
    res.json({ success: true, message: 'Pre-registration record deleted successfully.', id });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Student Login (supports Email+Password, Mobile/Email+OTP, or Student Name+Father's Number)
app.post('/api/pre-registrations/login', (req, res) => {
  try {
    const {
      mode,
      email,
      password,
      identifier,
      otp,
      student_name,
      student_number,
      father_number
    } = req.body;

    let reg = null;

    if (mode === 'otp' || (identifier && otp)) {
      const cleanId = normalizeOtpTarget(identifier);
      const cleanOtp = String(otp || '').trim();
      if (!cleanId || cleanOtp.length !== 6) {
        return res.status(400).json({
          success: false,
          error: 'Please enter your Mobile No. / Email ID and the 6-digit OTP.'
        });
      }

      const otpRecord = db.prepare(`
        SELECT * FROM otp_verifications
        WHERE target = ? AND otp_code = ? AND purpose = 'login'
        ORDER BY id DESC LIMIT 1
      `).get(cleanId, cleanOtp);

      if (!otpRecord) {
        return res.status(400).json({ success: false, error: 'Invalid OTP code. Please check and try again.' });
      }
      if (new Date(otpRecord.expires_at) < new Date()) {
        return res.status(400).json({ success: false, error: 'OTP has expired. Please request a new OTP.' });
      }

      reg = findRegistrationByIdentifier(cleanId);
      if (!reg) {
        return res.status(404).json({ success: false, error: 'No matching student registration found.' });
      }

      db.prepare('UPDATE otp_verifications SET verified = 1 WHERE id = ?').run(otpRecord.id);
      if (otpRecord.channel === 'email') {
        db.prepare('UPDATE pre_registrations SET email_verified = 1 WHERE id = ?').run(reg.id);
      } else {
        db.prepare('UPDATE pre_registrations SET mobile_verified = 1 WHERE id = ?').run(reg.id);
      }
    } else if (email && password) {
      const cleanEmail = normalizeEmail(email);
      reg = db.prepare('SELECT * FROM pre_registrations WHERE LOWER(TRIM(student_email)) = ? ORDER BY id DESC').get(cleanEmail);
      if (!reg || !verifyPassword(password, reg.password_hash)) {
        return res.status(401).json({
          success: false,
          error: 'Invalid Email ID or Password.'
        });
      }
    } else {
      const cleanName = String(student_name || '').trim().toLowerCase();
      const cleanPhone = normalizePhone(student_number || father_number);

      if (!cleanName || cleanPhone.length !== 10) {
        return res.status(400).json({
          success: false,
          error: 'Please enter Student Name and valid 10-digit Student Mobile Number.'
        });
      }

      const rows = db.prepare(`
        SELECT * FROM pre_registrations
        WHERE LOWER(TRIM(student_name)) = ?
        ORDER BY id DESC
      `).all(cleanName);

      reg = rows.find(r =>
        normalizePhone(r.student_number) === cleanPhone ||
        (!r.student_number && normalizePhone(r.father_number) === cleanPhone)
      );
      if (!reg) {
        return res.status(404).json({
          success: false,
          error: 'No matching student record found. Please verify Student Name and Student Mobile Number.'
        });
      }
    }

    if (reg.status === 'rejected') {
      return res.status(403).json({
        success: false,
        status: 'rejected',
        error: 'Your application has been rejected by the administration. The application form cannot be accessed.'
      });
    }

    if (reg.status !== 'proceed') {
      return res.status(403).json({
        success: false,
        status: reg.status,
        error: 'Your basic details are still pending admin review. Login will be enabled once the admin clicks Proceed.'
      });
    }

    // Check if student already started an 8-step application
    let existingApp = null;
    const cleanNameForApp = String(reg.student_name || '').trim().toLowerCase();
    const cleanPhoneForApp = normalizePhone(reg.father_number);
    const appCandidates = db.prepare(`
      SELECT * FROM applications
      WHERE LOWER(TRIM(candidate_name)) = ?
      ORDER BY id DESC
    `).all(cleanNameForApp);

    const matchedApp = appCandidates.find(a => normalizePhone(a.father_mobile) === cleanPhoneForApp);
    if (matchedApp) {
      const marks = db.prepare('SELECT * FROM qualifying_exam_marks WHERE application_id = ?').all(matchedApp.id);
      const ia_subjects = db.prepare('SELECT * FROM ia_assessment_subjects WHERE application_id = ?').all(matchedApp.id);
      const documents = db.prepare('SELECT * FROM application_documents WHERE application_id = ?').all(matchedApp.id);
      existingApp = { ...matchedApp, marks, ia_subjects, documents };
    }

    const { remark: _omittedRemark, password_hash: _omittedPw, ...studentSafeRegistration } = reg;
    const token = signAuthToken({
      type: 'student',
      regId: reg.id,
      student_name: reg.student_name,
      student_number: reg.student_number || '',
      father_number: reg.father_number || '',
      applicationId: existingApp ? existingApp.id : null
    });

    res.json({
      success: true,
      token,
      registration: studentSafeRegistration,
      application: existingApp
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Serve client production build if available
const clientDistPath = path.join(__dirname, '../client/dist');
if (fs.existsSync(clientDistPath)) {
  app.use(express.static(clientDistPath));
  app.use((req, res, next) => {
    if (req.method === 'GET' && !req.path.startsWith('/api') && !req.path.startsWith('/uploads')) {
      return res.sendFile(path.join(clientDistPath, 'index.html'));
    }
    next();
  });
}

// Error handling middleware
app.use((err, req, res, next) => {
  console.error('Unhandled server error:', err);
  res.status(err.status || 500).json({
    success: false,
    error: err.message || 'Internal Server Error'
  });
});

if (require.main === module) {
  app.listen(PORT, '127.0.0.1', () => {
    console.log(`RMC Application Server running on http://127.0.0.1:${PORT}`);
  });
}

module.exports = app;
