import React, { useState, useEffect } from 'react';
import {
  GraduationCap,
  ShieldCheck,
  UserCheck,
  ArrowRight,
  FileText,
  Search,
  Lock,
  Mail,
  Phone,
  CheckCircle2,
  AlertCircle,
  Calendar,
  Clock,
  BookOpen,
  Award,
  ChevronRight,
  ShieldAlert,
  Building2,
  Check,
  LogIn,
  RefreshCw,
  XCircle,
  Eye,
  EyeOff
} from 'lucide-react';

export default function AuthGateway({ onStudentProceedLogin, onAdminLogin, stats }) {
  const [cardTab, setCardTab] = useState('register'); // 'register' | 'login'
  const [loginMode, setLoginMode] = useState('password'); // 'password' | 'otp' | 'forgot'
  const [showLoginSecret, setShowLoginSecret] = useState(false);
  const [showStudentLoginModal, setShowStudentLoginModal] = useState(false);
  const [showAdminModal, setShowAdminModal] = useState(false);

  const scrollToAdmissionCard = (tab = 'register') => {
    setCardTab(tab);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Pre-registration Basic Details Form State
  const [basicForm, setBasicForm] = useState({
    student_name: '',
    student_number: '',
    student_email: '',
    password: '',
    father_name: '',
    mother_name: '',
    father_number: '',
    mother_number: '',
    biology_mark_12th: '',
    neet_mark: ''
  });
  const [basicSubmitting, setBasicSubmitting] = useState(false);
  const [basicError, setBasicError] = useState('');

  // Inline Email & Mobile OTP Verification during Registration
  const [emailOtpState, setEmailOtpState] = useState({ sent: false, verified: false, code: '', devOtp: '', loading: false, msg: '' });
  const [mobileOtpState, setMobileOtpState] = useState({ sent: false, verified: false, code: '', devOtp: '', loading: false, msg: '' });

  // Tracked Pre-registration & Login Button Visibility
  const [trackedReg, setTrackedReg] = useState(null);
  const [loginAvailable, setLoginAvailable] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);

  // Student Login State (Password, OTP, Forgot Password)
  const [loginName, setLoginName] = useState(() => localStorage.getItem('rmc_remembered_login') || '');
  const [loginFatherNumber, setLoginFatherNumber] = useState('');
  const [rememberLogin, setRememberLogin] = useState(() => Boolean(localStorage.getItem('rmc_remembered_login')));
  const [studentLoading, setStudentLoading] = useState(false);
  const [studentError, setStudentError] = useState('');
  const [studentInfo, setStudentInfo] = useState('');

  // Login via OTP state
  const [otpIdentifier, setOtpIdentifier] = useState('');
  const [otpDigits, setOtpDigits] = useState(['', '', '', '', '', '']);
  const [otpSentInfo, setOtpSentInfo] = useState('');
  const [otpSending, setOtpSending] = useState(false);

  // Forgot Password state
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotOtpSent, setForgotOtpSent] = useState(false);
  const [forgotOtpDigits, setForgotOtpDigits] = useState(['', '', '', '', '', '']);
  const [forgotNewPassword, setForgotNewPassword] = useState('');
  const [forgotDevOtp, setForgotDevOtp] = useState('');
  const [forgotLoading, setForgotLoading] = useState(false);

  const handleOtpDigitChange = (index, value, digits, setDigits, prefix) => {
    const clean = value.replace(/\D/g, '');
    if (clean.length > 1) {
      const next = [...digits];
      for (let i = 0; i < 6 && i < clean.length; i++) {
        next[i] = clean[i];
      }
      setDigits(next);
      const focusIdx = Math.min(clean.length, 5);
      document.getElementById(`${prefix}-${focusIdx}`)?.focus();
      return;
    }
    const next = [...digits];
    next[index] = clean;
    setDigits(next);
    if (clean && index < 5) {
      document.getElementById(`${prefix}-${index + 1}`)?.focus();
    }
  };

  const handleOtpKeyDown = (index, e, digits, prefix) => {
    if (e.key === 'Backspace' && !digits[index] && index > 0) {
      document.getElementById(`${prefix}-${index - 1}`)?.focus();
    }
  };

  const sendRegVerificationOtp = async (channel) => {
    const target = channel === 'email' ? basicForm.student_email : basicForm.father_number;
    const setter = channel === 'email' ? setEmailOtpState : setMobileOtpState;
    setter(prev => ({ ...prev, loading: true, msg: '' }));
    setBasicError('');
    try {
      const res = await fetch('/api/auth/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          target,
          channel,
          purpose: channel === 'email' ? 'verify_email' : 'verify_mobile'
        })
      });
      const data = await res.json();
      if (data.success) {
        setter(prev => ({
          ...prev,
          sent: true,
          loading: false,
          msg: data.message || 'OTP sent! Please check your email inbox.'
        }));
      } else {
        setter(prev => ({ ...prev, loading: false }));
        setBasicError(data.error || 'Failed to send OTP.');
      }
    } catch {
      setter(prev => ({ ...prev, loading: false }));
      setBasicError('Network error sending OTP.');
    }
  };

  const verifyRegOtp = async (channel) => {
    const target = channel === 'email' ? basicForm.student_email : basicForm.father_number;
    const state = channel === 'email' ? emailOtpState : mobileOtpState;
    const setter = channel === 'email' ? setEmailOtpState : setMobileOtpState;
    setter(prev => ({ ...prev, loading: true, msg: '' }));
    setBasicError('');
    try {
      const res = await fetch('/api/auth/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          target,
          channel,
          otp: state.code,
          purpose: channel === 'email' ? 'verify_email' : 'verify_mobile'
        })
      });
      const data = await res.json();
      if (data.success && data.verified) {
        setter(prev => ({ ...prev, verified: true, sent: false, loading: false, msg: 'Verified' }));
      } else {
        setter(prev => ({ ...prev, loading: false }));
        setBasicError(data.error || 'Invalid OTP.');
      }
    } catch {
      setter(prev => ({ ...prev, loading: false }));
      setBasicError('Network error verifying OTP.');
    }
  };

  // Admin Login State
  const [adminRole, setAdminRole] = useState('Administrative Officer');
  const [adminUsername, setAdminUsername] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminError, setAdminError] = useState('');
  const [adminLoading, setAdminLoading] = useState(false);

  const checkLoginAvailability = async (overrideId = null) => {
    setCheckingStatus(true);
    try {
      const savedId = overrideId || localStorage.getItem('rmc_pre_reg_id');
      const url = savedId
        ? `/api/pre-registrations/login-available?id=${encodeURIComponent(savedId)}`
        : '/api/pre-registrations/login-available';
      const res = await fetch(url);
      const data = await res.json();
      if (data.success) {
        setLoginAvailable(Boolean(data.loginAvailable));
        if (data.registration) {
          setTrackedReg(data.registration);
          if (data.registration.status === 'proceed') {
            setLoginName((prev) => prev || data.registration.student_name || '');
            setLoginFatherNumber((prev) => prev || data.registration.student_number || data.registration.father_number || '');
          }
        }
      }
    } catch (err) {
      console.error('Failed to check login availability:', err);
    } finally {
      setCheckingStatus(false);
    }
  };

  useEffect(() => {
    checkLoginAvailability();
  }, []);

  const handleBasicSubmit = async (e) => {
    e.preventDefault();
    setBasicError('');
    setBasicSubmitting(true);

    try {
      const res = await fetch('/api/pre-registrations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(basicForm)
      });
      const data = await res.json();
      if (data.success && data.registration) {
        localStorage.setItem('rmc_pre_reg_id', String(data.registration.id));
        setTrackedReg(data.registration);
        setBasicForm({
          student_name: '',
          student_number: '',
          student_email: '',
          password: '',
          father_name: '',
          mother_name: '',
          father_number: '',
          mother_number: '',
          biology_mark_12th: '',
          neet_mark: ''
        });
        setEmailOtpState({ sent: false, verified: false, code: '', devOtp: '', loading: false, msg: '' });
        setMobileOtpState({ sent: false, verified: false, code: '', devOtp: '', loading: false, msg: '' });
        checkLoginAvailability(data.registration.id);
      } else {
        setBasicError(data.error || 'Please fill in all required basic details.');
      }
    } catch (err) {
      setBasicError('Network error connecting to admission server. Please try again.');
    } finally {
      setBasicSubmitting(false);
    }
  };

  // Handle Unified Student (Name + Mobile / Email + Password) & Admin (Username + Password) Login
  const handleStudentLoginSubmit = async (e) => {
    e.preventDefault();
    const idVal = loginName.trim();
    const secretVal = loginFatherNumber.trim();
    if (!idVal || !secretVal) {
      setStudentError("Please enter Student Name & Mobile Number (or Admin Username & Password).");
      return;
    }
    setStudentLoading(true);
    setStudentError('');
    setStudentInfo('');

    try {
      if (rememberLogin) {
        localStorage.setItem('rmc_remembered_login', idVal);
      } else {
        localStorage.removeItem('rmc_remembered_login');
      }

      // Check if logging in as Admin / Dean
      const lowerId = idVal.toLowerCase();
      if (lowerId.includes('admin') || lowerId.includes('dean')) {
        const adminRes = await fetch('/api/admin/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: idVal,
            password: secretVal,
            role: lowerId.includes('dean') ? 'Dean' : 'Administrative Officer'
          })
        });
        const adminData = await adminRes.json();
        if (adminRes.ok && adminData.success && adminData.token) {
          localStorage.setItem('rmc_auth_token', adminData.token);
          setShowStudentLoginModal(false);
          onAdminLogin(adminData.admin);
          return;
        } else {
          setStudentError(adminData.error || 'Invalid admin username or password.');
          setStudentLoading(false);
          return;
        }
      }

      const payload = idVal.includes('@')
        ? { mode: 'password', email: idVal, password: secretVal }
        : { student_name: idVal, student_number: secretVal };

      const res = await fetch('/api/pre-registrations/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (data.success && data.registration) {
        if (data.token) localStorage.setItem('rmc_auth_token', data.token);
        setShowStudentLoginModal(false);
        onStudentProceedLogin(data.registration, data.application);
      } else {
        setStudentError(data.error || 'Login denied. Please check your details or admin approval status.');
      }
    } catch (err) {
      setStudentError('Network error connecting to admission server. Please try again.');
    } finally {
      setStudentLoading(false);
    }
  };

  // Send Login OTP
  const handleSendLoginOtp = async () => {
    if (!otpIdentifier.trim()) {
      setStudentError('Please enter your Mobile No. or Email ID.');
      return;
    }
    setOtpSending(true);
    setStudentError('');
    setOtpSentInfo('');
    try {
      const res = await fetch('/api/auth/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target: otpIdentifier.trim(), purpose: 'login' })
      });
      const data = await res.json();
      if (data.success) {
        setOtpSentInfo(data.message || 'OTP sent! Please check your inbox.');
      } else {
        setStudentError(data.error || 'Failed to send OTP.');
      }
    } catch {
      setStudentError('Network error sending OTP.');
    } finally {
      setOtpSending(false);
    }
  };

  // Submit Login via OTP
  const handleOtpLoginSubmit = async (e) => {
    e.preventDefault();
    const otpCode = otpDigits.join('');
    if (!otpIdentifier.trim() || otpCode.length !== 6) {
      setStudentError('Please enter your Mobile No./Email ID and 6-digit OTP.');
      return;
    }
    setStudentLoading(true);
    setStudentError('');
    try {
      const res = await fetch('/api/pre-registrations/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'otp', identifier: otpIdentifier.trim(), otp: otpCode })
      });
      const data = await res.json();
      if (data.success && data.registration) {
        if (data.token) localStorage.setItem('rmc_auth_token', data.token);
        setShowStudentLoginModal(false);
        onStudentProceedLogin(data.registration, data.application);
      } else {
        setStudentError(data.error || 'Invalid OTP or login denied.');
      }
    } catch {
      setStudentError('Network error verifying OTP.');
    } finally {
      setStudentLoading(false);
    }
  };

  // Forgot Password Submit
  const handleForgotPasswordSubmit = async (e) => {
    e.preventDefault();
    setStudentError('');
    setStudentInfo('');
    setForgotLoading(true);
    try {
      if (!forgotOtpSent) {
        const res = await fetch('/api/auth/forgot-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: forgotEmail.trim() })
        });
        const data = await res.json();
        if (data.success) {
          setForgotOtpSent(true);
          setStudentInfo(data.message || 'Reset OTP sent to your email. Please check your inbox.');
        } else {
          setStudentError(data.error || 'Could not send reset OTP.');
        }
      } else {
        const otpCode = forgotOtpDigits.join('');
        const res = await fetch('/api/auth/reset-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: forgotEmail.trim(),
            otp: otpCode,
            new_password: forgotNewPassword
          })
        });
        const data = await res.json();
        if (data.success) {
          setForgotOtpSent(false);
          setForgotOtpDigits(['', '', '', '', '', '']);
          setForgotNewPassword('');
          setForgotDevOtp('');
          setLoginName(forgotEmail.trim());
          setLoginMode('password');
          setStudentInfo(data.message || 'Password updated! Please log in.');
        } else {
          setStudentError(data.error || 'Failed to reset password.');
        }
      }
    } catch {
      setStudentError('Network error processing password reset.');
    } finally {
      setForgotLoading(false);
    }
  };

  const canShowLoginButton =
    trackedReg?.status === 'proceed' ||
    (loginAvailable && trackedReg?.status !== 'rejected');

  // Handle Admin Submit
  const handleAdminSubmit = async (e) => {
    e.preventDefault();
    setAdminLoading(true);
    setAdminError('');

    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: adminUsername,
          password: adminPassword,
          role: adminRole
        })
      });
      const data = await res.json();
      if (res.ok && data.success && data.token) {
        localStorage.setItem('rmc_auth_token', data.token);
        onAdminLogin(data.admin);
      } else {
        setAdminError(data.error || 'Invalid admin username or password.');
      }
    } catch {
      setAdminError('Network error authenticating admin.');
    } finally {
      setAdminLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f3f7fc] text-[#1c2733] flex flex-col justify-between font-sans">
      
      {/* 1. TOP NOTIFICATION BAR */}
      <div className="bg-[#0b3358] text-slate-200 text-xs py-2 px-4 border-b border-[#0F4475]">
        <div className="max-w-7xl mx-auto flex flex-wrap justify-between items-center gap-2">
          <div className="flex items-center space-x-3">
            <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-[#F4711E]/20 text-[#ffd2b9] border border-[#F4711E]/40">
              ADMISSION 2026–27
            </span>
            <span className="hidden sm:inline font-medium">Affiliated to The Tamil Nadu Dr. M.G.R. Medical University, Chennai - 32</span>
          </div>

          <div className="flex items-center space-x-4 text-[11px]">
            <span>Admissions Desk: <strong className="text-white">044-27176404 / 05</strong></span>
            <span className="hidden md:inline">Email: <strong className="text-white">admin@rmchri.edu.in</strong></span>
          </div>
        </div>
      </div>

      {/* 2. MAIN INSTITUTIONAL HEADER */}
      <header className="bg-white border-b border-[#e2e8f0] sticky top-0 z-30 shadow-xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3.5 flex justify-between items-center gap-4">
          
          {/* Logo & College Name */}
          <div className="flex items-center space-x-4">
            <div className="p-1 bg-white rounded-lg shrink-0">
              <img 
                src="/rmc-logo.png" 
                alt="Rajalakshmi HealthCity Logo" 
                className="h-10 sm:h-12 w-auto object-contain"
              />
            </div>
            <div className="border-l border-slate-200 pl-4 hidden sm:block">
              <span className="text-[10px] font-bold text-[#F4711E] uppercase tracking-widest block">
                Sri Devi Karumariamman Educational Trust
              </span>
              <h1 className="text-sm sm:text-base font-extrabold text-[#0F4475] uppercase tracking-tight leading-tight">
                Rajalakshmi Medical College Hospital &amp; Research Institute
              </h1>
              <p className="text-[11px] text-[#566271]">
                (Formerly Annaii Medical College and Hospital) • Pennalur, Sriperumbudur, Tamil Nadu – 602117
              </p>
            </div>
          </div>

        </div>
      </header>

      {/* 3. HERO BANNER (RIT Chennai Navy & Saffron Orange Theme) */}
      <section className="relative overflow-hidden bg-gradient-to-br from-[#0b2a5c] via-[#0F4475] to-[#0b3358] text-white py-12 sm:py-16 px-4 sm:px-6 lg:px-8 border-b-4 border-[#F4711E]">
        {/* Subtle ambient glow accents */}
        <div className="pointer-events-none absolute -top-24 -left-24 w-96 h-96 rounded-full bg-[#93c5fd]/15 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 right-1/4 w-[28rem] h-[28rem] rounded-full bg-[#F4711E]/20 blur-3xl" />

        <div className="relative max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          {/* Left Hero Typography */}
          <div className="lg:col-span-7 space-y-5 text-center lg:text-left">
            <p className="text-xs sm:text-sm font-bold tracking-[0.2em] uppercase text-[#ff8238]">
              Official Admission Portal • Pennalur, Sriperumbudur
            </p>

            <h2 className="text-3xl sm:text-4xl lg:text-5xl font-black tracking-tight leading-[1.1] uppercase">
              MBBS Admissions{' '}
              <span className="block text-[#F4711E] mt-1">2026–27</span>
            </h2>

            <div className="h-[2px] w-full max-w-lg mx-auto lg:mx-0 bg-gradient-to-r from-[#F4711E] via-[#ffd2b9]/60 to-transparent" />

            <p className="text-xs sm:text-sm text-slate-200 leading-relaxed max-w-xl mx-auto lg:mx-0">
              Welcome to Rajalakshmi Medical College Hospital &amp; Research Institute. Submit your basic academic &amp; NEET details for administrative scrutiny, then log in to complete your official 8-step MBBS admission application.
            </p>

            <div className="pt-2 flex flex-wrap justify-center lg:justify-start gap-x-6 gap-y-2 text-xs font-semibold text-slate-200">
              <div className="flex items-center space-x-2">
                <CheckCircle2 className="w-4 h-4 text-[#F4711E] shrink-0" />
                <span>TN Dr. M.G.R. Medical University</span>
              </div>
              <div className="flex items-center space-x-2">
                <CheckCircle2 className="w-4 h-4 text-[#F4711E] shrink-0" />
                <span>NMC Recognized • 150 Annual Intake</span>
              </div>
            </div>
          </div>

          {/* Right Floating Register / Login Card */}
          <div className="lg:col-span-5 flex justify-center lg:justify-end">
            <div className="w-full max-w-md bg-white text-[#1c2733] rounded-xl shadow-2xl p-6 sm:p-7 border border-[#e2e8f0]">
              <h3 className="text-base font-extrabold text-center text-[#0F4475] uppercase tracking-wide mb-4">
                Admissions Open 2026–27
              </h3>

              {/* Register | Login Tabs */}
              <div className="grid grid-cols-2 border-b border-slate-200 mb-5">
                <button
                  type="button"
                  onClick={() => {
                    setCardTab('register');
                    setBasicError('');
                  }}
                  className={`pb-2.5 text-xs font-bold uppercase tracking-wider transition-all border-b-2 ${
                    cardTab === 'register'
                      ? 'border-[#F4711E] text-[#0F4475]'
                      : 'border-transparent text-slate-400 hover:text-slate-700'
                  }`}
                >
                  Register
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCardTab('login');
                    setStudentError('');
                  }}
                  className={`pb-2.5 text-xs font-bold uppercase tracking-wider transition-all border-b-2 ${
                    cardTab === 'login'
                      ? 'border-[#F4711E] text-[#0F4475]'
                      : 'border-transparent text-slate-400 hover:text-slate-700'
                  }`}
                >
                  Login
                </button>
              </div>

              {cardTab === 'register' ? (
                trackedReg ? (
                  <div className="space-y-4">
                    <div
                      className={`p-4 rounded-xl border text-xs space-y-2 ${
                        trackedReg.status === 'proceed'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                          : trackedReg.status === 'rejected'
                          ? 'bg-rose-50 border-rose-200 text-rose-900'
                          : 'bg-amber-50 border-amber-200 text-amber-900'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-black uppercase tracking-wider text-[11px] flex items-center space-x-1.5">
                          {trackedReg.status === 'proceed' ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                          ) : trackedReg.status === 'rejected' ? (
                            <XCircle className="w-4 h-4 text-rose-600" />
                          ) : (
                            <Clock className="w-4 h-4 text-amber-600" />
                          )}
                          <span>
                            {trackedReg.status === 'proceed'
                              ? 'Approved — Ready to Login'
                              : trackedReg.status === 'rejected'
                              ? 'Application Rejected'
                              : 'Submitted — Pending Review'}
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => checkLoginAvailability(trackedReg.id)}
                          disabled={checkingStatus}
                          className="text-[11px] font-bold underline flex items-center space-x-1"
                        >
                          <RefreshCw className={`w-3 h-3 ${checkingStatus ? 'animate-spin' : ''}`} />
                          <span>Refresh</span>
                        </button>
                      </div>

                      <p className="font-semibold">
                        Student: <span className="uppercase">{trackedReg.student_name}</span>
                      </p>

                      {trackedReg.status === 'rejected' && (
                        <p className="text-[11px] font-semibold">
                          Your basic registration was rejected by the administration. The 8-step application form cannot be accessed.
                        </p>
                      )}
                    </div>

                    {canShowLoginButton && (
                      <button
                        type="button"
                        onClick={() => {
                          setStudentError('');
                          setCardTab('login');
                        }}
                        className="w-full py-3 px-4 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold uppercase tracking-wider rounded-lg shadow-sm transition-all flex items-center justify-center space-x-2"
                      >
                        <LogIn className="w-4 h-4" />
                        <span>Proceed to Student Login</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        localStorage.removeItem('rmc_pre_reg_id');
                        setTrackedReg(null);
                      }}
                      className="w-full py-2.5 px-4 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-lg transition-all"
                    >
                      Register Another Student
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleBasicSubmit} className="space-y-3">
                    {basicError && (
                      <div className="p-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-center space-x-2">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <span>{basicError}</span>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        required
                        value={basicForm.student_name}
                        onChange={(e) => setBasicForm({ ...basicForm, student_name: e.target.value })}
                        placeholder="Enter Student Name *"
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:ring-2 focus:ring-[#0F4475] focus:border-[#0F4475] outline-none"
                      />
                      <input
                        type="tel"
                        required
                        value={basicForm.student_number}
                        onChange={(e) => setBasicForm({ ...basicForm, student_number: e.target.value })}
                        placeholder="Student Mobile Number *"
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:ring-2 focus:ring-[#0F4475] focus:border-[#0F4475] outline-none"
                      />
                    </div>

                    <div>
                      <input
                        type="email"
                        required
                        value={basicForm.student_email}
                        onChange={(e) => setBasicForm({ ...basicForm, student_email: e.target.value })}
                        placeholder="Enter Email Address *"
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:ring-2 focus:ring-[#0F4475] focus:border-[#0F4475] outline-none"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        required
                        value={basicForm.father_name}
                        onChange={(e) => setBasicForm({ ...basicForm, father_name: e.target.value })}
                        placeholder="Father's Name *"
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:ring-2 focus:ring-[#0F4475] focus:border-[#0F4475] outline-none"
                      />
                      <input
                        type="text"
                        required
                        value={basicForm.mother_name}
                        onChange={(e) => setBasicForm({ ...basicForm, mother_name: e.target.value })}
                        placeholder="Mother's Name *"
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:ring-2 focus:ring-[#0F4475] focus:border-[#0F4475] outline-none"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="tel"
                        required
                        value={basicForm.father_number}
                        onChange={(e) => setBasicForm({ ...basicForm, father_number: e.target.value })}
                        placeholder="Father's Number *"
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:ring-2 focus:ring-[#0F4475] focus:border-[#0F4475] outline-none"
                      />
                      <input
                        type="tel"
                        required
                        value={basicForm.mother_number}
                        onChange={(e) => setBasicForm({ ...basicForm, mother_number: e.target.value })}
                        placeholder="Mother's Number *"
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:ring-2 focus:ring-[#0F4475] focus:border-[#0F4475] outline-none"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        max="200"
                        required
                        value={basicForm.biology_mark_12th}
                        onChange={(e) => setBasicForm({ ...basicForm, biology_mark_12th: e.target.value })}
                        placeholder="12th Biology Mark *"
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:ring-2 focus:ring-[#0F4475] focus:border-[#0F4475] outline-none"
                      />
                      <input
                        type="number"
                        min="0"
                        max="720"
                        required
                        value={basicForm.neet_mark}
                        onChange={(e) => setBasicForm({ ...basicForm, neet_mark: e.target.value })}
                        placeholder="NEET Mark (out of 720) *"
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:ring-2 focus:ring-[#0F4475] focus:border-[#0F4475] outline-none"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={basicSubmitting}
                      className="w-full py-2.5 px-4 bg-[#0F4475] hover:bg-[#0b3358] text-white text-xs font-bold uppercase tracking-wider rounded-md shadow-sm transition-all"
                    >
                      {basicSubmitting ? 'Submitting...' : 'Register'}
                    </button>
                  </form>
                )
              ) : loginMode === 'password' ? (
                <form onSubmit={handleStudentLoginSubmit} className="space-y-3">
                  {studentError && (
                    <div className="p-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-center space-x-2">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{studentError}</span>
                    </div>
                  )}
                  {studentInfo && (
                    <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-700 flex items-center space-x-2">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>{studentInfo}</span>
                    </div>
                  )}

                  <div>
                    <input
                      type="text"
                      required
                      value={loginName}
                      onChange={(e) => setLoginName(e.target.value)}
                      placeholder="Student Name / Admin Username *"
                      className="w-full px-3 py-2.5 text-xs border border-slate-300 rounded-md focus:ring-2 focus:ring-[#0F4475] focus:border-[#0F4475] outline-none"
                    />
                  </div>

                  <div className="relative">
                    <input
                      type={showLoginSecret ? 'text' : 'password'}
                      required
                      value={loginFatherNumber}
                      onChange={(e) => setLoginFatherNumber(e.target.value)}
                      placeholder="Student Mobile Number / Admin Password *"
                      className="w-full px-3 py-2.5 pr-9 text-xs border border-slate-300 rounded-md focus:ring-2 focus:ring-[#0F4475] focus:border-[#0F4475] outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowLoginSecret((prev) => !prev)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-[#0F4475]"
                      title={showLoginSecret ? 'Hide' : 'Show'}
                      aria-label={showLoginSecret ? 'Hide password or number' : 'Show password or number'}
                    >
                      {showLoginSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        setLoginMode('otp');
                        setStudentError('');
                        setStudentInfo('');
                      }}
                      className="text-[11px] font-semibold text-[#0F4475] hover:text-[#F4711E] transition-colors"
                    >
                      Login via OTP
                    </button>
                  </div>

                  <label className="flex items-center space-x-2 text-xs text-[#566271] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={rememberLogin}
                      onChange={(e) => setRememberLogin(e.target.checked)}
                      className="rounded border-slate-300 text-[#0F4475] focus:ring-[#0F4475]"
                    />
                    <span>Check to remember your login details</span>
                  </label>

                  <button
                    type="submit"
                    disabled={studentLoading}
                    className="w-full py-2.5 px-4 bg-[#0F4475] hover:bg-[#0b3358] text-white text-xs font-bold uppercase tracking-wider rounded-md shadow-sm transition-all"
                  >
                    {studentLoading ? 'Verifying...' : 'LOGIN'}
                  </button>

                  <div className="pt-1 text-center space-y-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setLoginMode('forgot');
                        setStudentError('');
                        setStudentInfo('');
                        setForgotOtpSent(false);
                      }}
                      className="block w-full text-xs font-semibold text-[#0F4475] hover:text-[#F4711E]"
                    >
                      Forgot Password?
                    </button>
                    <button
                      type="button"
                      onClick={() => setCardTab('register')}
                      className="block w-full text-xs font-semibold text-[#0F4475] hover:text-[#F4711E]"
                    >
                      Click Here To Register
                    </button>
                  </div>
                </form>
              ) : loginMode === 'otp' ? (
                <form onSubmit={handleOtpLoginSubmit} className="space-y-3.5">
                  {studentError && (
                    <div className="p-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-center space-x-2">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{studentError}</span>
                    </div>
                  )}
                  {otpSentInfo && (
                    <div className="p-2.5 bg-[#f3f7fc] border border-[#c4d6e7] rounded-lg text-xs text-[#0F4475] font-semibold">
                      {otpSentInfo}
                    </div>
                  )}

                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      required
                      value={otpIdentifier}
                      onChange={(e) => setOtpIdentifier(e.target.value)}
                      placeholder="Enter Mobile No. / Email ID *"
                      className="flex-1 px-3 py-2.5 text-xs border border-slate-300 rounded-md focus:ring-2 focus:ring-[#0F4475] outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleSendLoginOtp}
                      disabled={otpSending}
                      className="px-3 py-2 bg-[#F4711E] hover:bg-[#d95f12] text-white text-[11px] font-bold rounded-md shrink-0"
                    >
                      {otpSending ? '...' : 'Send OTP'}
                    </button>
                  </div>

                  {/* 6-Digit OTP Boxes */}
                  <div className="grid grid-cols-6 gap-2 pt-1">
                    {otpDigits.map((digit, idx) => (
                      <input
                        key={idx}
                        id={`login-otp-${idx}`}
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        value={digit}
                        onChange={(e) => handleOtpDigitChange(idx, e.target.value, otpDigits, setOtpDigits, 'login-otp')}
                        onKeyDown={(e) => handleOtpKeyDown(idx, e, otpDigits, 'login-otp')}
                        className="w-full h-10 text-center text-sm font-bold border-b-2 border-[#0F4475] bg-[#f3f7fc] rounded-t-md focus:border-[#F4711E] outline-none font-mono"
                      />
                    ))}
                  </div>

                  <button
                    type="submit"
                    disabled={studentLoading}
                    className="w-full py-2.5 px-4 bg-[#0F4475] hover:bg-[#0b3358] text-white text-xs font-bold uppercase tracking-wider rounded-md shadow-sm transition-all"
                  >
                    {studentLoading ? 'Verifying...' : 'SUBMIT'}
                  </button>

                  <div className="pt-1 text-center space-y-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setLoginMode('password');
                        setStudentError('');
                      }}
                      className="block w-full text-xs font-semibold text-[#0F4475] hover:text-[#F4711E]"
                    >
                      Login Via Password
                    </button>
                    <button
                      type="button"
                      onClick={() => setCardTab('register')}
                      className="block w-full text-xs font-semibold text-[#0F4475] hover:text-[#F4711E]"
                    >
                      Click Here To Register
                    </button>
                  </div>
                </form>
              ) : (
                <form onSubmit={handleForgotPasswordSubmit} className="space-y-3.5">
                  {studentError && (
                    <div className="p-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-center space-x-2">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{studentError}</span>
                    </div>
                  )}
                  {studentInfo && (
                    <div className="p-2.5 bg-[#f3f7fc] border border-[#c4d6e7] rounded-lg text-xs text-[#0F4475] font-semibold">
                      {studentInfo}
                    </div>
                  )}

                  <div>
                    <input
                      type="email"
                      required
                      value={forgotEmail}
                      onChange={(e) => setForgotEmail(e.target.value)}
                      placeholder="Enter Your Registered Email ID *"
                      className="w-full px-3 py-2.5 text-xs border border-slate-300 rounded-md focus:ring-2 focus:ring-[#0F4475] outline-none"
                    />
                  </div>

                  {forgotOtpSent && (
                    <>
                      <div className="grid grid-cols-6 gap-2">
                        {forgotOtpDigits.map((digit, idx) => (
                          <input
                            key={idx}
                            id={`forgot-otp-${idx}`}
                            type="text"
                            inputMode="numeric"
                            maxLength={6}
                            value={digit}
                            onChange={(e) => handleOtpDigitChange(idx, e.target.value, forgotOtpDigits, setForgotOtpDigits, 'forgot-otp')}
                            onKeyDown={(e) => handleOtpKeyDown(idx, e, forgotOtpDigits, 'forgot-otp')}
                            className="w-full h-10 text-center text-sm font-bold border-b-2 border-[#0F4475] bg-[#f3f7fc] rounded-t-md focus:border-[#F4711E] outline-none font-mono"
                          />
                        ))}
                      </div>
                      <div>
                        <input
                          type="password"
                          required
                          minLength={4}
                          value={forgotNewPassword}
                          onChange={(e) => setForgotNewPassword(e.target.value)}
                          placeholder="Enter New Password *"
                          className="w-full px-3 py-2.5 text-xs border border-slate-300 rounded-md focus:ring-2 focus:ring-[#0F4475] outline-none"
                        />
                      </div>
                    </>
                  )}

                  <button
                    type="submit"
                    disabled={forgotLoading}
                    className="w-full py-2.5 px-4 bg-[#0F4475] hover:bg-[#0b3358] text-white text-xs font-bold uppercase tracking-wider rounded-md shadow-sm transition-all"
                  >
                    {forgotLoading ? 'Please wait...' : forgotOtpSent ? 'RESET PASSWORD' : 'SUBMIT'}
                  </button>

                  <div className="pt-1 text-center space-y-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setLoginMode('password');
                        setStudentError('');
                        setStudentInfo('');
                      }}
                      className="block w-full text-xs font-semibold text-[#0F4475] hover:text-[#F4711E]"
                    >
                      Login Now
                    </button>
                    <button
                      type="button"
                      onClick={() => setCardTab('register')}
                      className="block w-full text-xs font-semibold text-[#0F4475] hover:text-[#F4711E]"
                    >
                      Click Here To Register
                    </button>
                  </div>
                </form>
              )}

            </div>
          </div>

        </div>
      </section>

      {/* 3B. INSTITUTIONAL HIGHLIGHTS STRIP */}
      <section className="bg-[#0b3358] text-white border-b border-[#0F4475]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 text-center">
          {[
            { value: '150', label: 'Annual MBBS Intake' },
            { value: '750+', label: 'Teaching Hospital Beds' },
            { value: '18+', label: 'Medical Departments' },
            { value: '24/7', label: 'Trauma & Critical Care' },
            { value: '100%', label: 'NMC & MGR Univ. Norms' },
            { value: '2026–27', label: 'CBME Curriculum Batch' }
          ].map((item) => (
            <div key={item.label} className="p-3 rounded-xl bg-white/5 border border-white/10">
              <div className="text-xl sm:text-2xl font-black text-[#F4711E] tracking-tight">{item.value}</div>
              <div className="text-[11px] font-semibold text-slate-200 mt-0.5">{item.label}</div>
            </div>
          ))}
        </div>
      </section>

      {/* 5C. SIMPLE 4-STEP ADMISSION JOURNEY */}
      <section className="py-14 bg-[#f3f7fc] text-[#1c2733] px-4 sm:px-6 lg:px-8">
        <div className="max-w-7xl mx-auto">
          <div className="text-center max-w-2xl mx-auto mb-10">
            <span className="text-xs font-bold text-[#F4711E] uppercase tracking-[0.2em] block mb-1">
              Admission Process
            </span>
            <h3 className="text-2xl sm:text-3xl font-black text-[#0F4475] tracking-tight">
              Simple Steps to Join RMC
            </h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {[
              { num: '01', title: 'Register Basic Details', desc: 'Submit your name, parent contacts, 12th Biology & NEET marks.' },
              { num: '02', title: 'Admin Scrutiny', desc: 'College admissions cell reviews your eligibility & enables access.' },
              { num: '03', title: 'Student Login', desc: 'Log in with Student Name & Father’s Number once approved.' },
              { num: '04', title: '8-Step Application', desc: 'Complete your official 14-page MBBS booklet & print for campus.' }
            ].map((step) => (
              <div
                key={step.num}
                className="bg-white border border-[#e2e8f0] p-6 rounded-2xl shadow-xs hover:border-[#F4711E] transition-all"
              >
                <div className="text-2xl font-black text-[#F4711E] font-mono mb-2">{step.num}</div>
                <h4 className="text-sm font-extrabold text-[#0F4475] uppercase tracking-wide mb-1.5">{step.title}</h4>
                <p className="text-xs text-[#566271] leading-relaxed">{step.desc}</p>
              </div>
            ))}
          </div>

          <div className="mt-10 bg-gradient-to-r from-[#0F4475] to-[#0b3358] text-white rounded-2xl p-6 sm:p-8 flex flex-col md:flex-row items-center justify-between gap-4 shadow-xl border-l-4 border-[#F4711E]">
            <div>
              <h4 className="text-lg sm:text-xl font-black uppercase tracking-tight">
                Begin Your Medical Journey at RMC
              </h4>
              <p className="text-xs sm:text-sm font-medium text-slate-200 mt-0.5">
                Where talent meets clinical opportunity • Admissions Desk: +91 044-27176404 / 05
              </p>
            </div>
            <button
              type="button"
              onClick={() => scrollToAdmissionCard('register')}
              className="px-6 py-3 bg-[#F4711E] hover:bg-[#d95f12] text-white text-xs font-extrabold uppercase tracking-wider rounded-xl shadow-md transition-all flex items-center space-x-2 shrink-0"
            >
              <span>Apply Now</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </section>

      {/* 6. STUDENT LOGIN MODAL (2 FIELDS: STUDENT NAME + FATHER'S NUMBER) */}
      {showStudentLoginModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn">
          <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-6 sm:p-7 space-y-5">
            <div className="flex justify-between items-start border-b border-slate-200 pb-3">
              <div>
                <span className="text-[10px] font-bold text-emerald-700 uppercase tracking-widest block">Approved Candidate Access</span>
                <h3 className="text-base font-bold text-[#0f294a] uppercase">Student Application Login</h3>
              </div>
              <button
                onClick={() => setShowStudentLoginModal(false)}
                className="text-slate-400 hover:text-slate-700 text-sm font-bold"
              >
                ✕
              </button>
            </div>

            {studentError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-center space-x-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{studentError}</span>
              </div>
            )}

            <form onSubmit={handleStudentLoginSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                  Student Name *
                </label>
                <input
                  type="text"
                  value={loginName}
                  onChange={(e) => setLoginName(e.target.value)}
                  placeholder="Enter exact Student Name"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#0f294a] outline-none font-medium"
                  required
                  autoFocus
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                  Student Mobile Number *
                </label>
                <input
                  type="tel"
                  value={loginFatherNumber}
                  onChange={(e) => setLoginFatherNumber(e.target.value)}
                  placeholder="Enter 10-digit Student Mobile Number"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#0f294a] outline-none font-medium"
                  required
                />
              </div>

              <div className="flex justify-end space-x-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowStudentLoginModal(false)}
                  className="px-4 py-2 border border-slate-300 rounded-lg text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={studentLoading}
                  className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition-all shadow-sm"
                >
                  {studentLoading ? 'Verifying...' : 'Login & Open Form'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 7. ADMIN / STAFF LOGIN MODAL */}
      {showAdminModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn">
          <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-6 sm:p-7 space-y-5">
            <div className="flex justify-between items-start border-b border-slate-200 pb-3">
              <div>
                <span className="text-[10px] font-bold text-teal-700 uppercase tracking-widest block">College Admission Cell</span>
                <h3 className="text-base font-bold text-[#0f294a] uppercase">Office Scrutiny &amp; Dean Portal</h3>
              </div>
              <button 
                onClick={() => setShowAdminModal(false)}
                className="text-slate-400 hover:text-slate-700 text-sm font-bold"
              >
                ✕
              </button>
            </div>

            {adminError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-center space-x-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{adminError}</span>
              </div>
            )}

            <form onSubmit={handleAdminSubmit} className="space-y-4">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                  Designated Staff Role
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {['Administrative Officer', 'Dean'].map((role) => (
                    <button
                      type="button"
                      key={role}
                      onClick={() => setAdminRole(role)}
                      className={`py-2 px-2 text-xs font-bold rounded-lg border transition-all text-center ${
                        adminRole === role
                          ? 'bg-[#0f294a] text-white border-[#0f294a] shadow-xs'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      {role}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                  Official Email / Username
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={adminUsername}
                    onChange={(e) => setAdminUsername(e.target.value)}
                    placeholder="e.g. admin1"
                    className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#0f294a] outline-none font-medium"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                  Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="password"
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                    placeholder="Enter password"
                    className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#0f294a] outline-none"
                    required
                  />
                </div>
              </div>

              <div className="flex justify-end space-x-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAdminModal(false)}
                  className="px-4 py-2 border border-slate-300 rounded-lg text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={adminLoading}
                  className="px-5 py-2 bg-[#0f294a] hover:bg-[#163a66] text-white rounded-lg text-xs font-bold transition-all shadow-sm"
                >
                  {adminLoading ? 'Authenticating...' : `Log in as ${adminRole}`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 8. PROFESSIONAL INSTITUTIONAL FOOTER */}
      <footer className="bg-[#0b1d3a] text-slate-400 text-xs py-10 border-t border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-8 mb-8 pb-8 border-b border-slate-800">
            
            {/* Col 1 */}
            <div className="space-y-3">
              <div className="bg-white p-2 rounded-lg inline-block">
                <img src="/rmc-logo.png" alt="Rajalakshmi HealthCity" className="h-9 w-auto object-contain" />
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Rajalakshmi Medical College Hospital &amp; Research Institute is run by Sri Devi Karumariamman Educational Trust and affiliated to The Tamil Nadu Dr. M.G.R. Medical University, Chennai.
              </p>
            </div>

            {/* Col 2 */}
            <div className="space-y-2">
              <span className="text-white font-bold uppercase tracking-wider block">Campus Address</span>
              <p className="text-[11px] leading-relaxed text-slate-400">
                Rajalakshmi HealthCity,<br />
                Pennalur Village, Sriperumbudur Taluk,<br />
                Kanchipuram District,<br />
                Tamil Nadu – 602117
              </p>
            </div>

            {/* Col 3 */}
            <div className="space-y-2">
              <span className="text-white font-bold uppercase tracking-wider block">Admissions Helpdesk</span>
              <p className="text-[11px] text-slate-400">Phone: 044-27176404 / 05 / 06 / 07</p>
              <p className="text-[11px] text-slate-400">Email: admin@rmchri.edu.in</p>
              <p className="text-[11px] text-slate-400">Dean Office: deanrmc@rmchri.edu.in</p>
            </div>

          </div>

          <div className="flex flex-col sm:flex-row justify-between items-center text-[11px] text-slate-500 gap-2">
            <span>© 2026 Rajalakshmi Medical College Hospital &amp; Research Institute. All rights reserved.</span>
            <span>Application for Admission into MBBS Degree Course 2026–27</span>
          </div>
        </div>
      </footer>

    </div>
  );
}
