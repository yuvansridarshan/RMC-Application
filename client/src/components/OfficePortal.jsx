import React, { useState, useEffect, useRef } from 'react';
import { Search, Filter, Eye, CheckCircle2, XCircle, FileText, Printer, Building2, UserCheck, ShieldCheck, RefreshCw, Download, Award, Clock, Phone, FileSpreadsheet, ChevronDown, Trash2 } from 'lucide-react';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { withAuthToken } from '../main';

export default function OfficePortal({ onSelectPrint, onSelectEdit }) {
  const [portalTab, setPortalTab] = useState('pre_registrations'); // 'pre_registrations' | 'applications'

  // Pre-registration state
  const [preRegs, setPreRegs] = useState([]);
  const [preRegCounts, setPreRegCounts] = useState({ total: 0, pending: 0, proceed: 0, rejected: 0 });
  const [preRegLoading, setPreRegLoading] = useState(true);
  const [preRegSearch, setPreRegSearch] = useState('');
  const [preRegStatusFilter, setPreRegStatusFilter] = useState('');
  const [remarkDrafts, setRemarkDrafts] = useState({});
  const [adminNameDrafts, setAdminNameDrafts] = useState({});
  const [updatingId, setUpdatingId] = useState(null);
  const [showPreRegExportMenu, setShowPreRegExportMenu] = useState(false);
  const preRegExportMenuRef = useRef(null);

  const [applications, setApplications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [quotaFilter, setQuotaFilter] = useState('');
  const [stats, setStats] = useState(null);

  // Selected application for verification modal
  const [selectedApp, setSelectedApp] = useState(null);
  const [verificationForm, setVerificationForm] = useState({
    admission_no: '',
    office_verified_by: 'Administrative Officer (College)',
    office_verification_status: 'Verified',
    office_verification_remarks: '',
    dean_approval_status: 'Approved',
    dean_remarks: '',
    status: 'verified'
  });
  const [savingVerification, setSavingVerification] = useState(false);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const exportMenuRef = useRef(null);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(event.target)) {
        setShowExportMenu(false);
      }
      if (preRegExportMenuRef.current && !preRegExportMenuRef.current.contains(event.target)) {
        setShowPreRegExportMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const fetchPreRegistrations = async () => {
    setPreRegLoading(true);
    try {
      const params = new URLSearchParams();
      if (preRegSearch) params.append('search', preRegSearch);
      if (preRegStatusFilter) params.append('status', preRegStatusFilter);

      const res = await fetch(`/api/pre-registrations?${params.toString()}`);
      const data = await res.json();
      if (data.success) {
        setPreRegs(data.registrations);
        setPreRegCounts(data.counts);
        const drafts = {};
        const adminDrafts = {};
        data.registrations.forEach((r) => {
          drafts[r.id] = r.remark || '';
          adminDrafts[r.id] = r.admin_name || '';
        });
        setRemarkDrafts(drafts);
        setAdminNameDrafts(adminDrafts);
      }
    } catch (err) {
      console.error('Error fetching pre-registrations:', err);
    } finally {
      setPreRegLoading(false);
    }
  };

  useEffect(() => {
    fetchPreRegistrations();
  }, [preRegStatusFilter]);

  const handlePreRegDecision = async (reg, decisionStatus) => {
    setUpdatingId(reg.id);
    try {
      const res = await fetch(`/api/pre-registrations/${reg.id}/decision`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: decisionStatus,
          remark: remarkDrafts[reg.id] ?? '',
          admin_name: adminNameDrafts[reg.id] ?? '',
          student_name: reg.student_name,
          student_number: reg.student_number,
          father_name: reg.father_name,
          mother_name: reg.mother_name,
          father_number: reg.father_number,
          mother_number: reg.mother_number,
          biology_mark_12th: reg.biology_mark_12th,
          neet_mark: reg.neet_mark
        })
      });
      const data = await res.json();
      if (data.success) {
        await fetchPreRegistrations();
      } else {
        alert(data.error || 'Failed to update status');
      }
    } catch (err) {
      alert('Network error updating student decision');
    } finally {
      setUpdatingId(null);
    }
  };

  const handleDeletePreReg = async (reg) => {
    if (!window.confirm(`Delete basic registration for "${reg.student_name}" (#${reg.id})?`)) {
      return;
    }
    setUpdatingId(reg.id);
    try {
      const res = await fetch(`/api/pre-registrations/${reg.id}`, {
        method: 'DELETE'
      });
      const data = await res.json();
      if (data.success) {
        await fetchPreRegistrations();
      } else {
        alert(data.error || 'Failed to delete record');
      }
    } catch {
      alert('Network error deleting record');
    } finally {
      setUpdatingId(null);
    }
  };

  const handleDeleteApplication = async (app) => {
    if (!window.confirm(`Delete application "${app.application_no}" (${app.candidate_name || 'Draft'})? This cannot be undone.`)) {
      return;
    }
    try {
      const res = await fetch(`/api/applications/${app.id}`, {
        method: 'DELETE'
      });
      const data = await res.json();
      if (data.success) {
        await fetchApplications();
      } else {
        alert(data.error || 'Failed to delete application');
      }
    } catch {
      alert('Network error deleting application');
    }
  };

  const handleExportPreRegsCSV = () => {
    if (preRegs.length === 0) return;
    const headers = [
      'ID',
      'Student Name',
      "Father's Name",
      "Mother's Name",
      "Father's Number",
      "Mother's Number",
      '12th Biology Mark',
      'NEET Mark',
      'Status',
      'Remark',
      'Admin Name',
      'Submitted At'
    ];
    const rows = preRegs.map((r) => [
      r.id,
      `"${(r.student_name || '').replace(/"/g, '""')}"`,
      `"${(r.father_name || '').replace(/"/g, '""')}"`,
      `"${(r.mother_name || '').replace(/"/g, '""')}"`,
      `"${r.father_number || ''}"`,
      `"${r.mother_number || ''}"`,
      r.biology_mark_12th ?? '',
      r.neet_mark ?? '',
      `"${(r.status || 'pending').toUpperCase()}"`,
      `"${(remarkDrafts[r.id] ?? r.remark ?? '').replace(/"/g, '""')}"`,
      `"${(adminNameDrafts[r.id] ?? r.admin_name ?? '').replace(/"/g, '""')}"`,
      `"${r.created_at || ''}"`
    ]);
    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `RMC_Basic_Registrations_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setShowPreRegExportMenu(false);
  };

  const handleExportPreRegsXLSX = () => {
    if (preRegs.length === 0) return;
    const data = preRegs.map((r) => ({
      'ID': r.id,
      'Student Name': (r.student_name || '').toUpperCase(),
      "Father's Name": r.father_name || '',
      "Mother's Name": r.mother_name || '',
      "Father's Number": r.father_number || '',
      "Mother's Number": r.mother_number || '',
      '12th Biology Mark': r.biology_mark_12th ?? '',
      'NEET Mark': r.neet_mark ?? '',
      'Status': (r.status || 'pending').toUpperCase(),
      'Remark': remarkDrafts[r.id] ?? r.remark ?? '',
      'Admin Name': adminNameDrafts[r.id] ?? r.admin_name ?? '',
      'Submitted At': r.created_at ? new Date(r.created_at).toLocaleString() : ''
    }));
    const worksheet = XLSX.utils.json_to_sheet(data);
    const colWidths = Object.keys(data[0]).map((key) => ({
      wch: Math.max(key.length, ...data.map((row) => String(row[key] || '').length)) + 3
    }));
    worksheet['!cols'] = colWidths;
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Basic Registrations');
    XLSX.writeFile(workbook, `RMC_Basic_Registrations_${new Date().toISOString().slice(0, 10)}.xlsx`);
    setShowPreRegExportMenu(false);
  };

  const fetchApplications = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (searchTerm) params.append('search', searchTerm);
      if (statusFilter) params.append('status', statusFilter);
      if (quotaFilter) params.append('quota', quotaFilter);

      const res = await fetch(`/api/applications?${params.toString()}`);
      const data = await res.json();
      if (data.success) {
        setApplications(data.applications);
      }

      const statsRes = await fetch('/api/stats');
      const statsData = await statsRes.json();
      if (statsData.success) {
        setStats(statsData.stats);
      }
    } catch (err) {
      console.error('Error fetching applications:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchApplications();
  }, [statusFilter, quotaFilter]);

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    fetchApplications();
  };

  const handleOpenPrint = async (app) => {
    try {
      const res = await fetch(`/api/applications/${app.id}`);
      const data = await res.json();
      if (data.success && data.application) {
        onSelectPrint(data.application);
        return;
      }
    } catch (err) {
      console.error('Failed to load full application for print:', err);
    }
    onSelectPrint(app);
  };

  const handleOpenVerify = async (app) => {
    try {
      const res = await fetch(`/api/applications/${app.id}`);
      const data = await res.json();
      if (data.success) {
        setSelectedApp(data.application);
        setVerificationForm({
          admission_no: data.application.admission_no || '',
          office_verified_by: data.application.office_verified_by || 'Administrative Officer (College)',
          office_verification_status: data.application.office_verification_status || 'Verified',
          office_verification_remarks: data.application.office_verification_remarks || '',
          dean_approval_status: data.application.dean_approval_status || 'Approved',
          dean_remarks: data.application.dean_remarks || '',
          status: data.application.status === 'draft' ? 'submitted' : data.application.status
        });
      }
    } catch (err) {
      alert('Failed to load application details');
    }
  };

  const handleSaveVerification = async (e) => {
    e.preventDefault();
    setSavingVerification(true);
    try {
      const res = await fetch(`/api/applications/${selectedApp.id}/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(verificationForm)
      });
      const data = await res.json();
      if (data.success) {
        alert('Verification & Admission status updated successfully.');
        setSelectedApp(null);
        fetchApplications();
      } else {
        alert(data.error || 'Failed to update verification');
      }
    } catch (err) {
      alert('Error updating verification');
    } finally {
      setSavingVerification(false);
    }
  };

  const handleExportCSV = () => {
    if (applications.length === 0) return;
    const headers = ['Application ID', 'Admission No', 'Candidate Name', 'Student Mobile', 'Father Name', 'Father Mobile', 'Mother Name', 'Mother Mobile', 'Gender', 'Category', 'NEET Roll', 'NEET Score', 'Quota', 'Type', 'Status'];
    const rows = applications.map(a => [
      `"${a.application_no}"`,
      `"${a.admission_no || ''}"`,
      `"${a.candidate_name || ''}"`,
      `"${a.student_mobile || ''}"`,
      `"${a.father_name || ''}"`,
      `"${a.father_mobile || ''}"`,
      `"${a.mother_name || ''}"`,
      `"${a.mother_mobile || ''}"`,
      `"${a.gender || ''}"`,
      `"${a.category || ''}"`,
      `"${a.neet_roll_no || ''}"`,
      a.neet_marks || '',
      `"${a.allotted_quota || ''}"`,
      `"${a.student_type || ''}"`,
      `"${a.status || ''}"`
    ]);
    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `RMC_MBBS_Admissions_Roster_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setShowExportMenu(false);
  };

  const handleExportXLSX = () => {
    if (applications.length === 0) return;
    const data = applications.map(a => ({
      'Application ID': a.application_no || '',
      'Admission No': a.admission_no || 'Pending',
      'Candidate Name': (a.candidate_name || '').toUpperCase(),
      'Student Mobile': a.student_mobile || '',
      "Father's Name": a.father_name || '',
      "Father's Mobile": a.father_mobile || '',
      "Mother's Name": a.mother_name || '',
      "Mother's Mobile": a.mother_mobile || '',
      'Gender': a.gender || '',
      'Category': a.category || '',
      'NEET Roll No': a.neet_roll_no || '',
      'NEET Score': a.neet_marks !== null && a.neet_marks !== undefined ? a.neet_marks : '',
      'Quota': a.allotted_quota || '',
      'Type': a.student_type || '',
      'Status': (a.status || '').toUpperCase()
    }));

    const worksheet = XLSX.utils.json_to_sheet(data);
    
    // Set friendly column widths
    const colWidths = Object.keys(data[0]).map(key => ({
      wch: Math.max(key.length, ...data.map(r => String(r[key] || '').length)) + 3
    }));
    worksheet['!cols'] = colWidths;

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Admissions Roster');
    XLSX.writeFile(workbook, `RMC_MBBS_Admissions_Roster_${new Date().toISOString().slice(0, 10)}.xlsx`);
    setShowExportMenu(false);
  };

  const handleExportPDF = () => {
    if (applications.length === 0) return;
    const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
    const pageWidth = doc.internal.pageSize.getWidth();

    // Top Header Banner
    doc.setFillColor(15, 41, 74); // #0f294a
    doc.rect(0, 0, pageWidth, 54, 'F');

    // College Name & Subtitle
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.text('RAJALAKSHMI MEDICAL COLLEGE HOSPITAL & RESEARCH INSTITUTE', 36, 22);

    doc.setTextColor(45, 212, 191); // Teal
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text('MBBS ADMISSION SCRUTINY REGISTRY — 2026–27', 36, 38);

    doc.setTextColor(203, 213, 225); // Slate 300
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    const dateStr = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    doc.text(`Generated: ${dateStr}  |  Total Candidates: ${applications.length}`, pageWidth - 36, 38, { align: 'right' });

    // Table Data
    const tableHeaders = [
      ['App ID', 'Candidate Name', 'Student No.', "Father's No.", "Mother's No.", 'NEET Roll', 'NEET Score', 'Quota', 'Cat', 'Type', 'Status', 'Adm No.']
    ];

    const tableRows = applications.map(a => [
      a.application_no || '',
      (a.candidate_name || 'Draft').toUpperCase(),
      a.student_mobile || '—',
      a.father_mobile || '—',
      a.mother_mobile || '—',
      a.neet_roll_no || '—',
      a.neet_marks !== null && a.neet_marks !== undefined ? `${a.neet_marks}/720` : '—',
      a.allotted_quota || '—',
      a.category || '—',
      a.student_type || '—',
      (a.status || 'draft').toUpperCase(),
      a.admission_no || '—'
    ]);

    autoTable(doc, {
      startY: 65,
      head: tableHeaders,
      body: tableRows,
      theme: 'grid',
      headStyles: {
        fillColor: [15, 41, 74],
        textColor: [255, 255, 255],
        fontSize: 7.5,
        fontStyle: 'bold',
        halign: 'left',
        cellPadding: 4
      },
      bodyStyles: {
        fontSize: 7,
        textColor: [30, 41, 59],
        cellPadding: 3.5
      },
      alternateRowStyles: {
        fillColor: [248, 250, 252]
      },
      columnStyles: {
        0: { cellWidth: 80, fontStyle: 'bold' },
        1: { cellWidth: 95 },
        2: { cellWidth: 62 },
        3: { cellWidth: 62 },
        4: { cellWidth: 62 },
        5: { cellWidth: 55 },
        6: { cellWidth: 48, halign: 'center' },
        7: { cellWidth: 50 },
        8: { cellWidth: 32 },
        9: { cellWidth: 48 },
        10: { cellWidth: 48, halign: 'center' },
        11: { cellWidth: 70 }
      },
      margin: { top: 65, right: 30, bottom: 30, left: 30 },
      didDrawPage: () => {
        doc.setFontSize(7.5);
        doc.setTextColor(148, 163, 184);
        doc.text(
          `Rajalakshmi Medical College, Pennalur • Page ${doc.internal.getNumberOfPages()}`,
          pageWidth / 2,
          doc.internal.pageSize.getHeight() - 15,
          { align: 'center' }
        );
      }
    });

    doc.save(`RMC_MBBS_Admissions_Roster_${new Date().toISOString().slice(0, 10)}.pdf`);
    setShowExportMenu(false);
  };

  return (
    <div className="max-w-7xl mx-auto px-4 py-8 space-y-6 animate-fadeIn">
      {/* Portal Header */}
      <div className="bg-[#0f294a] text-white p-6 rounded-2xl shadow-sm flex flex-col md:flex-row justify-between items-start md:items-center gap-4 border-l-4 border-teal-500">
        <div>
          <div className="text-[11px] font-bold text-teal-400 uppercase tracking-widest flex items-center gap-1.5">
            <Building2 className="w-4 h-4 text-teal-400" />
            Pennalur Campus Admission Cell • Verification Division
          </div>
          <h2 className="text-xl sm:text-2xl font-black uppercase tracking-tight mt-0.5">
            Administrative Officer &amp; Dean Scrutiny Portal
          </h2>
          <p className="text-xs text-slate-300 mt-1 max-w-2xl">
            In-person verification registry for MBBS 2026–27 admissions. Scrutinize 5 notarized stamp bonds on ₹200 paper, verify qualifying exam eligibility, assign Admission Numbers, and record Dean admission approvals.
          </p>
        </div>

        <div className="flex items-center space-x-2 shrink-0">
          <div className="relative" ref={exportMenuRef}>
            <button
              type="button"
              onClick={() => setShowExportMenu(!showExportMenu)}
              className="px-3.5 py-2 bg-white/10 hover:bg-white/20 text-white rounded-lg text-xs font-bold flex items-center space-x-1.5 transition-all border border-white/20 shadow-xs cursor-pointer"
              title="Export admissions roster in various formats"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Roster</span>
              <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-200 ${showExportMenu ? 'rotate-180' : ''}`} />
            </button>

            {showExportMenu && (
              <div className="absolute right-0 mt-2 w-64 bg-white rounded-xl shadow-2xl border border-slate-200 py-1.5 z-50 text-slate-800 animate-fadeIn">
                <div className="px-3.5 py-1.5 border-b border-slate-100 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                  Select Format
                </div>

                {/* Excel XLSX */}
                <button
                  type="button"
                  onClick={handleExportXLSX}
                  className="w-full text-left px-3.5 py-2.5 hover:bg-emerald-50 flex items-center space-x-3 transition-colors group cursor-pointer"
                >
                  <div className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0 group-hover:bg-emerald-600 group-hover:text-white transition-colors">
                    <FileSpreadsheet className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-slate-900 group-hover:text-emerald-800">Excel Spreadsheet (.xlsx)</div>
                    <div className="text-[10px] text-slate-500">Auto-formatted with all columns</div>
                  </div>
                </button>

                {/* PDF Document */}
                <button
                  type="button"
                  onClick={handleExportPDF}
                  className="w-full text-left px-3.5 py-2.5 hover:bg-rose-50 flex items-center space-x-3 transition-colors group cursor-pointer border-t border-slate-100"
                >
                  <div className="w-8 h-8 rounded-lg bg-rose-100 text-rose-700 flex items-center justify-center shrink-0 group-hover:bg-rose-600 group-hover:text-white transition-colors">
                    <FileText className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-slate-900 group-hover:text-rose-800">PDF Document (.pdf)</div>
                    <div className="text-[10px] text-slate-500">Official landscape tabular roster</div>
                  </div>
                </button>

                {/* CSV File */}
                <button
                  type="button"
                  onClick={handleExportCSV}
                  className="w-full text-left px-3.5 py-2.5 hover:bg-blue-50 flex items-center space-x-3 transition-colors group cursor-pointer border-t border-slate-100"
                >
                  <div className="w-8 h-8 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center shrink-0 group-hover:bg-blue-600 group-hover:text-white transition-colors">
                    <Download className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-slate-900 group-hover:text-blue-800">CSV Spreadsheet (.csv)</div>
                    <div className="text-[10px] text-slate-500">Standard comma-separated format</div>
                  </div>
                </button>
              </div>
            )}
          </div>

          <button
            onClick={fetchApplications}
            className="px-3.5 py-2 bg-teal-600 hover:bg-teal-500 text-white rounded-lg text-xs font-bold flex items-center space-x-1.5 transition-all shadow-xs"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Portal Tab Switcher */}
      <div className="flex flex-wrap gap-2 bg-white p-2 rounded-xl border border-slate-200 shadow-xs">
        <button
          type="button"
          onClick={() => setPortalTab('pre_registrations')}
          className={`px-4 py-2.5 rounded-lg text-xs font-bold transition-all flex items-center space-x-2 ${
            portalTab === 'pre_registrations'
              ? 'bg-[#0f294a] text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <UserCheck className="w-4 h-4" />
          <span>1. Basic Details Scrutiny (Proceed / Reject)</span>
          {preRegCounts.pending > 0 && (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-400 text-slate-950">
              {preRegCounts.pending} Pending
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setPortalTab('applications')}
          className={`px-4 py-2.5 rounded-lg text-xs font-bold transition-all flex items-center space-x-2 ${
            portalTab === 'applications'
              ? 'bg-[#0f294a] text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <FileText className="w-4 h-4" />
          <span>2. Full 8-Step Applications Registry ({stats?.total ?? applications.length})</span>
        </button>
      </div>

      {portalTab === 'pre_registrations' && (
        <div className="space-y-5">
          {/* Pre-Reg Header & Export */}
          <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
            <div>
              <h3 className="text-base font-black text-[#0f294a] uppercase tracking-tight">
                Student Basic Details &amp; Eligibility Scrutiny
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Review initial student entries, add remarks, and click <strong>Proceed</strong> (enables Student Login for the 8-step form) or <strong>Reject</strong> (blocks application form).
              </p>
            </div>

            <div className="flex items-center space-x-2 shrink-0">
              <div className="relative" ref={preRegExportMenuRef}>
                <button
                  type="button"
                  onClick={() => setShowPreRegExportMenu(!showPreRegExportMenu)}
                  className="px-3.5 py-2 bg-[#0f294a] hover:bg-[#163a66] text-white rounded-lg text-xs font-bold flex items-center space-x-1.5 transition-all shadow-xs"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export Excel / CSV</span>
                  <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showPreRegExportMenu ? 'rotate-180' : ''}`} />
                </button>

                {showPreRegExportMenu && (
                  <div className="absolute right-0 mt-2 w-56 bg-white rounded-xl shadow-2xl border border-slate-200 py-1.5 z-50 text-slate-800">
                    <button
                      type="button"
                      onClick={handleExportPreRegsXLSX}
                      className="w-full text-left px-3.5 py-2.5 hover:bg-emerald-50 flex items-center space-x-2.5 text-xs font-bold text-slate-800"
                    >
                      <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                      <span>Export Excel (.xlsx)</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleExportPreRegsCSV}
                      className="w-full text-left px-3.5 py-2.5 hover:bg-blue-50 flex items-center space-x-2.5 text-xs font-bold text-slate-800 border-t border-slate-100"
                    >
                      <Download className="w-4 h-4 text-blue-600" />
                      <span>Export CSV (.csv)</span>
                    </button>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={fetchPreRegistrations}
                className="px-3.5 py-2 bg-teal-600 hover:bg-teal-500 text-white rounded-lg text-xs font-bold flex items-center space-x-1.5 transition-all"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${preRegLoading ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            </div>
          </div>

          {/* Pre-Reg Metric Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">Total Entries</span>
              <span className="text-2xl font-black text-[#0f294a] mt-0.5 block">{preRegCounts.total}</span>
            </div>
            <div className="bg-white p-4 rounded-xl border border-amber-200 shadow-xs bg-amber-50/30">
              <span className="text-[10px] font-bold text-amber-700 uppercase tracking-wider block">Pending Review</span>
              <span className="text-2xl font-black text-amber-900 mt-0.5 block">{preRegCounts.pending}</span>
            </div>
            <div className="bg-white p-4 rounded-xl border border-emerald-200 shadow-xs bg-emerald-50/30">
              <span className="text-[10px] font-bold text-emerald-700 uppercase tracking-wider block">Proceeded (Login Enabled)</span>
              <span className="text-2xl font-black text-emerald-900 mt-0.5 block">{preRegCounts.proceed}</span>
            </div>
            <div className="bg-white p-4 rounded-xl border border-rose-200 shadow-xs bg-rose-50/30">
              <span className="text-[10px] font-bold text-rose-700 uppercase tracking-wider block">Rejected</span>
              <span className="text-2xl font-black text-rose-900 mt-0.5 block">{preRegCounts.rejected}</span>
            </div>
          </div>

          {/* Search & Filter */}
          <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs flex flex-col md:flex-row gap-3 justify-between items-center">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                fetchPreRegistrations();
              }}
              className="flex-1 w-full md:w-auto relative"
            >
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={preRegSearch}
                onChange={(e) => setPreRegSearch(e.target.value)}
                placeholder="Search by student name, father's name, mother's name, or mobile..."
                className="w-full pl-9 pr-24 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#0f294a] outline-none"
              />
              <button
                type="submit"
                className="absolute right-1 top-1 px-3 py-1 bg-[#0f294a] text-white text-[11px] font-bold rounded-md hover:bg-[#163a66]"
              >
                Search
              </button>
            </form>

            <select
              value={preRegStatusFilter}
              onChange={(e) => setPreRegStatusFilter(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white outline-none font-medium text-slate-700"
            >
              <option value="">All Statuses</option>
              <option value="pending">Pending</option>
              <option value="proceed">Proceeded</option>
              <option value="rejected">Rejected</option>
            </select>
          </div>

          {/* Pre-Registrations Table */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
            {preRegLoading ? (
              <div className="p-12 text-center text-xs text-slate-500 font-medium">
                Loading student basic details...
              </div>
            ) : preRegs.length === 0 ? (
              <div className="p-12 text-center text-slate-500 space-y-2">
                <FileText className="w-8 h-8 mx-auto text-slate-300" />
                <p className="text-sm font-semibold text-slate-700">No student basic details submitted yet</p>
                <p className="text-xs text-slate-400">New entries from the student gateway will appear here.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-700 uppercase text-[10px] font-extrabold border-b border-slate-200 tracking-wider">
                    <tr>
                      <th className="px-4 py-3">Student Name</th>
                      <th className="px-4 py-3">Father's Name &amp; No.</th>
                      <th className="px-4 py-3">Mother's Name &amp; No.</th>
                      <th className="px-4 py-3 text-center">12th Bio Mark</th>
                      <th className="px-4 py-3 text-center">NEET Mark</th>
                      <th className="px-4 py-3 text-center">Status</th>
                      <th className="px-4 py-3 min-w-[200px]">Remark</th>
                      <th className="px-4 py-3 min-w-[160px]">Admin Name</th>
                      <th className="px-4 py-3 text-right">Action (Proceed / Reject)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {preRegs.map((reg) => (
                      <tr key={reg.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="px-4 py-3 font-bold text-slate-900 uppercase">
                          {reg.student_name}
                          <div className="text-[10px] font-normal text-slate-400 font-mono">
                            #{reg.id} • {new Date(reg.created_at).toLocaleDateString()}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-800">{reg.father_name}</div>
                          <div className="text-[11px] font-mono text-blue-700">{reg.father_number}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-800">{reg.mother_name}</div>
                          <div className="text-[11px] font-mono text-purple-700">{reg.mother_number}</div>
                        </td>
                        <td className="px-4 py-3 text-center font-bold text-slate-800">
                          {reg.biology_mark_12th}
                        </td>
                        <td className="px-4 py-3 text-center font-bold text-teal-800">
                          {reg.neet_mark} / 720
                        </td>
                        <td className="px-4 py-3 text-center">
                          <span
                            className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase ${
                              reg.status === 'proceed'
                                ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                : reg.status === 'rejected'
                                ? 'bg-rose-100 text-rose-800 border border-rose-300'
                                : 'bg-amber-100 text-amber-800 border border-amber-300'
                            }`}
                          >
                            {reg.status}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <input
                            type="text"
                            value={remarkDrafts[reg.id] ?? ''}
                            onChange={(e) =>
                              setRemarkDrafts((prev) => ({ ...prev, [reg.id]: e.target.value }))
                            }
                            placeholder="Enter admin remark..."
                            className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#0f294a] outline-none bg-white"
                          />
                        </td>
                        <td className="px-4 py-3">
                          <input
                            type="text"
                            value={adminNameDrafts[reg.id] ?? ''}
                            onChange={(e) =>
                              setAdminNameDrafts((prev) => ({ ...prev, [reg.id]: e.target.value }))
                            }
                            placeholder="Enter admin name..."
                            className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#0f294a] outline-none bg-white"
                          />
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center space-x-1.5">
                            <button
                              type="button"
                              disabled={updatingId === reg.id}
                              onClick={() => handlePreRegDecision(reg, 'proceed')}
                              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-lg text-[11px] font-bold inline-flex items-center space-x-1 transition-all shadow-xs"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Proceed</span>
                            </button>
                            <button
                              type="button"
                              disabled={updatingId === reg.id}
                              onClick={() => handlePreRegDecision(reg, 'rejected')}
                              className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white rounded-lg text-[11px] font-bold inline-flex items-center space-x-1 transition-all shadow-xs"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              <span>Reject</span>
                            </button>
                            <button
                              type="button"
                              disabled={updatingId === reg.id}
                              onClick={() => handleDeletePreReg(reg)}
                              className="px-2.5 py-1.5 bg-slate-100 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-300 disabled:opacity-50 text-slate-700 border border-slate-300 rounded-lg text-[11px] font-bold inline-flex items-center space-x-1 transition-all"
                              title="Delete record"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Delete</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {portalTab === 'applications' && (
        <>
      {/* Metric Cards */}
      {stats && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">Total Applications</span>
            <span className="text-2xl font-black text-[#0f294a] mt-0.5 block">{stats.total}</span>
            <span className="text-[10px] text-slate-400">Total in registry</span>
          </div>
          <div className="bg-white p-4 rounded-xl border border-blue-200 shadow-xs bg-blue-50/30">
            <span className="text-[10px] font-bold text-blue-700 uppercase tracking-wider block">Submitted</span>
            <span className="text-2xl font-black text-blue-900 mt-0.5 block">{stats.submitted}</span>
            <span className="text-[10px] text-blue-600">Awaiting scrutiny</span>
          </div>
          <div className="bg-white p-4 rounded-xl border border-teal-200 shadow-xs bg-teal-50/30">
            <span className="text-[10px] font-bold text-teal-700 uppercase tracking-wider block">Verified (AO)</span>
            <span className="text-2xl font-black text-teal-900 mt-0.5 block">{stats.verified}</span>
            <span className="text-[10px] text-teal-600">Documents verified</span>
          </div>
          <div className="bg-white p-4 rounded-xl border border-emerald-200 shadow-xs bg-emerald-50/30">
            <span className="text-[10px] font-bold text-emerald-700 uppercase tracking-wider block">Dean Approved</span>
            <span className="text-2xl font-black text-emerald-900 mt-0.5 block">{stats.approved}</span>
            <span className="text-[10px] text-emerald-600">Admission confirmed</span>
          </div>
          <div className="bg-white p-4 rounded-xl border border-amber-200 shadow-xs bg-amber-50/30 col-span-2 sm:col-span-1">
            <span className="text-[10px] font-bold text-amber-700 uppercase tracking-wider block">Drafts</span>
            <span className="text-2xl font-black text-amber-900 mt-0.5 block">{stats.drafts}</span>
            <span className="text-[10px] text-amber-600">Incomplete / saved</span>
          </div>
        </div>
      )}

      {/* Search & Filter Toolbar */}
      <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs flex flex-col md:flex-row gap-3 justify-between items-center">
        <form onSubmit={handleSearchSubmit} className="flex-1 w-full md:w-auto relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search candidate by name, application ID, NEET roll no, or mobile..."
            className="w-full pl-9 pr-24 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#0f294a] outline-none"
          />
          <button
            type="submit"
            className="absolute right-1 top-1 px-3 py-1 bg-[#0f294a] text-white text-[11px] font-bold rounded-md hover:bg-[#163a66] transition-all"
          >
            Search
          </button>
        </form>

        <div className="flex items-center gap-2 w-full md:w-auto justify-end">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white outline-none font-medium text-slate-700"
          >
            <option value="">All Statuses</option>
            <option value="submitted">Submitted</option>
            <option value="verified">Verified</option>
            <option value="approved">Dean Approved</option>
            <option value="draft">Draft</option>
          </select>

          <select
            value={quotaFilter}
            onChange={(e) => setQuotaFilter(e.target.value)}
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white outline-none font-medium text-slate-700"
          >
            <option value="">All Quotas</option>
            <option value="Govt.">Govt. Quota</option>
            <option value="Magt.">Management Quota</option>
            <option value="NRI">NRI Quota</option>
          </select>
        </div>
      </div>

      {/* Records Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        {loading ? (
          <div className="p-12 text-center text-xs text-slate-500 font-medium">
            Loading admissions registry records...
          </div>
        ) : applications.length === 0 ? (
          <div className="p-12 text-center text-slate-500 space-y-2">
            <FileText className="w-8 h-8 mx-auto text-slate-300" />
            <p className="text-sm font-semibold text-slate-700">No application records found</p>
            <p className="text-xs text-slate-400">Try modifying your search criteria or resetting filters.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-700 uppercase text-[10px] font-extrabold border-b border-slate-200 tracking-wider">
                <tr>
                  <th className="px-4 py-3">Application ID &amp; Roll</th>
                  <th className="px-4 py-3">Candidate Particulars</th>
                  <th className="px-4 py-3">Parent Contacts</th>
                  <th className="px-4 py-3">NEET 2026 Score</th>
                  <th className="px-4 py-3">Quota &amp; Category</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3 text-center">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {applications.map((app) => (
                  <tr key={app.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="px-4 py-3">
                      <div className="font-mono font-bold text-[#0f294a]">{app.application_no}</div>
                      <div className="text-[10px] text-slate-500 font-mono">
                        {app.roll_no ? `Roll: ${app.roll_no}` : (app.admission_no ? `Adm: ${app.admission_no}` : 'No Roll Assigned')}
                      </div>
                    </td>

                    <td className="px-4 py-3 font-semibold text-slate-900 uppercase">
                      <div className="flex items-center space-x-2">
                        {app.candidate_photo_url ? (
                          <img src={withAuthToken(app.candidate_photo_url)} alt="Candidate" className="w-7 h-8 object-cover rounded border border-slate-300" />
                        ) : null}
                        <div>
                          <div>{app.candidate_name || <span className="text-slate-400 font-normal italic">Untitled Draft</span>}</div>
                          {app.student_mobile && (
                            <span className="text-[10px] text-slate-500 font-normal font-mono block">{app.student_mobile}</span>
                          )}
                        </div>
                      </div>
                    </td>

                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="space-y-1">
                        <div className="flex items-center space-x-1.5">
                          <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">
                            Father
                          </span>
                          <span className="font-mono text-slate-800 text-[11px] font-semibold">
                            {app.father_mobile ? (
                              <a href={`tel:${app.father_mobile}`} className="hover:text-blue-600 hover:underline">
                                {app.father_mobile}
                              </a>
                            ) : (
                              <span className="text-slate-400 font-sans italic text-[10px] font-normal">—</span>
                            )}
                          </span>
                        </div>
                        <div className="flex items-center space-x-1.5">
                          <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-purple-50 text-purple-700 border border-purple-200">
                            Mother
                          </span>
                          <span className="font-mono text-slate-800 text-[11px] font-semibold">
                            {app.mother_mobile ? (
                              <a href={`tel:${app.mother_mobile}`} className="hover:text-purple-600 hover:underline">
                                {app.mother_mobile}
                              </a>
                            ) : (
                              <span className="text-slate-400 font-sans italic text-[10px] font-normal">—</span>
                            )}
                          </span>
                        </div>
                      </div>
                    </td>

                    <td className="px-4 py-3">
                      <div className="font-mono font-semibold">{app.neet_roll_no || '—'}</div>
                      <div className="text-[10px] font-bold text-teal-800">
                        {app.neet_marks !== null && app.neet_marks !== undefined ? `${app.neet_marks} / 720` : '—'}
                      </div>
                    </td>

                    <td className="px-4 py-3">
                      <span className="font-semibold text-slate-800">{app.allotted_quota || '—'}</span>
                      <span className="text-slate-500 text-[10px] block">{app.category || '—'}</span>
                    </td>

                    <td className="px-4 py-3 text-slate-700">
                      {app.student_type || '—'}
                    </td>

                    <td className="px-4 py-3 text-center">
                      <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                        app.status === 'verified'
                          ? 'bg-teal-100 text-teal-800 border border-teal-200'
                          : app.status === 'approved'
                          ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                          : app.status === 'submitted'
                          ? 'bg-blue-100 text-blue-800 border border-blue-200'
                          : 'bg-amber-100 text-amber-800 border border-amber-200'
                      }`}>
                        {app.status}
                      </span>
                    </td>

                    <td className="px-4 py-3 text-right space-x-1.5 whitespace-nowrap">
                      <button
                        onClick={() => handleOpenVerify(app)}
                        className="px-2.5 py-1.5 bg-[#0f294a] hover:bg-[#163a66] text-white rounded text-[11px] font-bold transition-all inline-flex items-center space-x-1 shadow-2xs"
                        title="Document Scrutiny & Verification"
                      >
                        <UserCheck className="w-3.5 h-3.5" />
                        <span>Scrutiny</span>
                      </button>

                      <button
                        onClick={() => handleOpenPrint(app)}
                        className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-[11px] font-semibold border border-slate-300 transition-all inline-flex items-center space-x-1"
                        title="Print 14-page document"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>Print Booklet</span>
                      </button>

                      <button
                        onClick={() => handleDeleteApplication(app)}
                        className="px-2.5 py-1.5 bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white rounded text-[11px] font-semibold border border-rose-200 transition-all inline-flex items-center space-x-1"
                        title="Delete application"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* VERIFICATION SCRUTINY MODAL */}
      {selectedApp && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto animate-fadeIn">
          <div className="bg-white rounded-2xl shadow-2xl max-w-3xl w-full p-6 sm:p-7 space-y-5 my-8 max-h-[90vh] overflow-y-auto">
            
            <div className="flex justify-between items-start border-b border-slate-200 pb-3">
              <div>
                <span className="text-[10px] font-bold text-teal-700 uppercase tracking-widest block">
                  In-Person Document Scrutiny &amp; Admission Order
                </span>
                <h3 className="text-lg font-black text-[#0f294a] uppercase">
                  {selectedApp.candidate_name} ({selectedApp.application_no})
                </h3>
                <p className="text-xs text-slate-500 font-mono mt-0.5">
                  NEET Roll: {selectedApp.neet_roll_no} • NEET Score: {selectedApp.neet_marks}/720 • Quota: {selectedApp.allotted_quota}
                </p>
              </div>

              <button
                onClick={() => setSelectedApp(null)}
                className="text-slate-400 hover:text-slate-700 font-bold text-lg p-1"
              >
                ✕
              </button>
            </div>

            {/* 5 Notarized Bonds Check Table */}
            <div className="space-y-2">
              <h4 className="text-xs font-bold text-[#0f294a] uppercase tracking-wider flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-teal-700" />
                ₹200 Non-Judicial Stamp Paper Bonds Verification
              </h4>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                {[
                  { name: '1. Genuine Certificates Bond', status: selectedApp.bond1_submitted, file: selectedApp.bond1_file_url },
                  { name: '2. Non-Seat Blocking Declaration', status: selectedApp.bond2_submitted, file: selectedApp.bond2_file_url },
                  { name: '3. ₹10 Lakh Discontinuance Bond', status: selectedApp.bond3_submitted, file: selectedApp.bond3_file_url },
                  { name: '4. Tuition Fee & Vacant Seat Affidavit', status: selectedApp.bond4_submitted, file: selectedApp.bond4_file_url },
                  { name: '5. Anti-Ragging Notarized Affidavit', status: selectedApp.bond5_submitted, file: selectedApp.bond5_file_url }
                ].map((b, i) => (
                  <div key={i} className="p-2.5 bg-slate-50 border rounded-lg flex items-center justify-between">
                    <span className="font-medium text-slate-800 text-[11px]">{b.name}</span>
                    <div className="flex items-center space-x-2">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                        b.status === 'YES' ? 'bg-teal-100 text-teal-800' : 'bg-red-100 text-red-800'
                      }`}>
                        {b.status || 'NO'}
                      </span>
                      {b.file && (
                        <a
                          href={b.file}
                          target="_blank"
                          rel="noreferrer"
                          className="text-teal-700 hover:underline text-[11px] font-semibold"
                        >
                          View Document
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Scrutiny Action Form */}
            <form onSubmit={handleSaveVerification} className="space-y-4 pt-3 border-t border-slate-200">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                    Assign Official Admission Number
                  </label>
                  <input
                    type="text"
                    value={verificationForm.admission_no}
                    onChange={(e) => setVerificationForm({ ...verificationForm, admission_no: e.target.value })}
                    placeholder="e.g. RMC/MBBS/2026/042"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#0f294a] font-mono font-bold"
                  />
                  <p className="text-[10px] text-slate-400 mt-1">Official college admission register entry</p>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                    Verified By (Administrative Officer)
                  </label>
                  <input
                    type="text"
                    value={verificationForm.office_verified_by}
                    onChange={(e) => setVerificationForm({ ...verificationForm, office_verified_by: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-medium"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                  Administrative Officer Scrutiny Remarks
                </label>
                <textarea
                  rows="2"
                  value={verificationForm.office_verification_remarks}
                  onChange={(e) => setVerificationForm({ ...verificationForm, office_verification_remarks: e.target.value })}
                  placeholder="e.g. Verified all 5 original bonds on ₹200 stamp paper, NEET rank card, TC and marks sheets in person."
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                    Dean Admission Approval Status
                  </label>
                  <select
                    value={verificationForm.dean_approval_status}
                    onChange={(e) => setVerificationForm({ ...verificationForm, dean_approval_status: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white font-bold text-slate-800"
                  >
                    <option value="Approved">Approved (Admit to MBBS Phase 1)</option>
                    <option value="Pending">Pending Scrutiny</option>
                    <option value="Rejected">Rejected</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                    Dean Remarks
                  </label>
                  <input
                    type="text"
                    value={verificationForm.dean_remarks}
                    onChange={(e) => setVerificationForm({ ...verificationForm, dean_remarks: e.target.value })}
                    placeholder="e.g. Admitted to 1st MBBS 2026–27"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="flex justify-end space-x-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setSelectedApp(null)}
                  className="px-4 py-2 border border-slate-300 rounded-lg text-xs font-bold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  disabled={savingVerification}
                  className="px-5 py-2 bg-[#0f294a] hover:bg-[#163a66] text-white rounded-lg text-xs font-bold uppercase tracking-wider transition-all shadow-xs"
                >
                  {savingVerification ? 'Saving...' : 'Save Office Verification'}
                </button>
              </div>
            </form>

          </div>
        </div>
      )}
        </>
      )}
    </div>
  );
}
