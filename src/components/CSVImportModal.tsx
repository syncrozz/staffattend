import React, { useState } from 'react';
import { FileSpreadsheet, Upload, Download, AlertCircle, RefreshCw, X, FileText } from 'lucide-react';
import { Staff } from '../types';
import { processStaffCSV, getSampleStaffCSV, CSVImportResult } from '../utils/csvHelper';
import { soundService } from '../services/soundService';
import { formatDisplayName } from '../utils/staffUtils';

interface CSVImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  institutionId: string;
  institutionSlug?: string;
  currentStaffList: Staff[];
  onSyncComplete: (staffToUpsert: Staff[], summary: { addedCount: number; updatedCount: number }) => Promise<void>;
}

export const CSVImportModal: React.FC<CSVImportModalProps> = ({
  isOpen,
  onClose,
  institutionId,
  institutionSlug,
  currentStaffList,
  onSyncComplete
}) => {
  const [mode, setMode] = useState<'upload' | 'paste'>('upload');
  const [csvRawText, setCsvRawText] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<CSVImportResult | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  if (!isOpen) return null;

  const parseText = (text: string) => {
    return processStaffCSV(text, currentStaffList, {
      institutionId
    });
  };

  // Handle File Upload
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setFileName(file.name);
    setSyncError(null);
    const reader = new FileReader();
    reader.onload = (evt) => {
      const text = evt.target?.result as string;
      if (text) {
        setCsvRawText(text);
        setImportResult(parseText(text));
      }
    };
    reader.readAsText(file);
  };

  // Handle Textarea Change
  const handleTextChange = (text: string) => {
    setCsvRawText(text);
    setSyncError(null);
    if (text.trim()) {
      setImportResult(parseText(text));
    } else {
      setImportResult(null);
    }
  };

  // Download Sample Template
  const handleDownloadSample = () => {
    const sampleText = getSampleStaffCSV();
    const institutionCode = (institutionSlug || institutionId)
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '_');
    const blob = new Blob([sampleText], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `STAFFATTEND_${institutionCode}_staff_attendance_template.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // Execute Sync (upserts only added + updated rows, leaving existing unrelated staff untouched)
  const handleConfirmSync = async () => {
    if (
      !importResult ||
      importResult.errors.length > 0 ||
      (importResult.added.length === 0 && importResult.updated.length === 0) ||
      isSyncing
    ) {
      return;
    }

    const staffToUpsert = [...importResult.updated, ...importResult.added];
    setSyncError(null);
    setIsSyncing(true);
    try {
      await onSyncComplete(staffToUpsert, {
        addedCount: importResult.added.length,
        updatedCount: importResult.updated.length
      });
      soundService.playSuccess();
      setCsvRawText('');
      setFileName(null);
      setImportResult(null);
      onClose();
    } catch (error) {
      setSyncError(
        error instanceof Error ? error.message : 'Failed to sync staff records. Please check for duplicate emails and try again.'
      );
    } finally {
      setIsSyncing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-2xl w-full p-6 shadow-2xl space-y-5 text-white max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 pb-3 flex-shrink-0">
          <div className="flex items-center space-x-2.5">
            <div className="p-2.5 bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 rounded-xl">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-base text-white">Import & Sync Staff CSV Data</h3>
              <p className="text-xs text-slate-400">Automatically match and update staff records from a CSV file</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Action Bar & Mode Switch */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-800/60 p-3 rounded-2xl border border-slate-700/60 flex-shrink-0">
          <div className="flex items-center space-x-2">
            <button
              onClick={() => setMode('upload')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer flex items-center space-x-1.5 ${
                mode === 'upload'
                  ? 'bg-indigo-600 text-white shadow-md'
                  : 'bg-slate-800 text-slate-400 hover:text-white'
              }`}
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Upload CSV File</span>
            </button>
            <button
              onClick={() => setMode('paste')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer flex items-center space-x-1.5 ${
                mode === 'paste'
                  ? 'bg-indigo-600 text-white shadow-md'
                  : 'bg-slate-800 text-slate-400 hover:text-white'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Paste CSV Text</span>
            </button>
          </div>

          <button
            onClick={handleDownloadSample}
            className="bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 text-xs font-semibold px-3 py-1.5 rounded-xl transition-colors flex items-center space-x-1.5 cursor-pointer self-start sm:self-auto"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download CSV Template</span>
          </button>
        </div>

        {/* Mode Content */}
        <div className="space-y-4 overflow-y-auto flex-1 pr-1">
          {mode === 'upload' ? (
            <div className="border-2 border-dashed border-slate-700 hover:border-indigo-500/70 rounded-2xl p-6 text-center bg-slate-800/30 transition-all cursor-pointer relative">
              <input
                type="file"
                accept=".csv, text/csv"
                onChange={handleFileUpload}
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
              />
              <Upload className="w-8 h-8 text-indigo-400 mx-auto mb-2" />
              <p className="text-xs font-bold text-slate-200">
                {fileName ? `Selected File: ${fileName}` : 'Click or drag your CSV file here'}
              </p>
              <p className="text-[11px] text-slate-400 mt-1">
                Supported format: CSV (Recommended columns:{' '}
                <code className="text-indigo-300">Staff ID, Full Name, Department, Position, Email, Phone</code>)
              </p>
            </div>
          ) : (
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Paste CSV data below (including header row):
              </label>
              <textarea
                rows={5}
                value={csvRawText}
                onChange={(e) => handleTextChange(e.target.value)}
                placeholder={`Staff ID,Full Name,Department,Position,Email,Phone\nST010,"Dr. Amirul","Computer Science","Lecturer","amirul@inst.edu.my","+60 19-3334455"`}
                className="w-full bg-slate-800/80 border border-slate-700 rounded-2xl p-3 text-xs font-mono text-white focus:outline-none focus:border-indigo-500"
              />
            </div>
          )}

          {/* Import Result & Sync Preview */}
          {importResult && (
            <div className="space-y-3 pt-2">
              {importResult.errors.length > 0 ? (
                <div className="p-3 bg-rose-950/60 border border-rose-500/40 rounded-2xl text-xs text-rose-300 space-y-1">
                  <div className="flex items-center space-x-1.5 font-bold">
                    <AlertCircle className="w-4 h-4 text-rose-400" />
                    <span>CSV Parsing Error</span>
                  </div>
                  {importResult.errors.map((err, idx) => (
                    <p key={idx} className="text-[11px]">
                      • {err}
                    </p>
                  ))}
                </div>
              ) : (
                <>
                  {/* Summary Badges */}
                  <div className="grid grid-cols-3 gap-3 text-center">
                    <div className="p-3 bg-emerald-950/60 border border-emerald-500/30 rounded-2xl">
                      <div className="text-lg font-bold text-emerald-400">{importResult.added.length}</div>
                      <div className="text-[10px] text-emerald-300 font-medium">New Staff (Add)</div>
                    </div>
                    <div className="p-3 bg-blue-950/60 border border-blue-500/30 rounded-2xl">
                      <div className="text-lg font-bold text-blue-400">{importResult.updated.length}</div>
                      <div className="text-[10px] text-blue-300 font-medium">Updated Staff (Update)</div>
                    </div>
                    <div className="p-3 bg-slate-800 border border-slate-700 rounded-2xl">
                      <div className="text-lg font-bold text-slate-300">{importResult.skipped}</div>
                      <div className="text-[10px] text-slate-400 font-medium">Skipped Rows</div>
                    </div>
                  </div>

                  {/* Preview Table */}
                  <div className="border border-slate-800 rounded-2xl overflow-hidden max-h-48 overflow-y-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-800/80 text-slate-400 text-[10px] uppercase font-mono sticky top-0">
                        <tr>
                          <th className="p-2.5">Status</th>
                          <th className="p-2.5">Staff ID</th>
                          <th className="p-2.5">Full Name</th>
                          <th className="p-2.5">Department</th>
                          <th className="p-2.5">Position</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/60">
                        {importResult.added.map((staf) => (
                          <tr key={staf.id} className="bg-emerald-950/20 text-slate-200">
                            <td className="p-2.5">
                              <span className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[9px] font-bold px-2 py-0.5 rounded">
                                NEW
                              </span>
                            </td>
                            <td className="p-2.5 font-mono font-bold text-emerald-400">{staf.id}</td>
                            <td className="p-2.5 font-medium">{formatDisplayName(staf.name)}</td>
                            <td className="p-2.5 text-slate-400">{staf.department}</td>
                            <td className="p-2.5 text-slate-400">{staf.position}</td>
                          </tr>
                        ))}
                        {importResult.updated.map((staf) => (
                          <tr key={staf.id} className="bg-blue-950/20 text-slate-200">
                            <td className="p-2.5">
                              <span className="bg-blue-500/20 text-blue-300 border border-blue-500/30 text-[9px] font-bold px-2 py-0.5 rounded">
                                UPDATE
                              </span>
                            </td>
                            <td className="p-2.5 font-mono font-bold text-blue-400">{staf.id}</td>
                            <td className="p-2.5 font-medium">{formatDisplayName(staf.name)}</td>
                            <td className="p-2.5 text-slate-400">{staf.department}</td>
                            <td className="p-2.5 text-slate-400">{staf.position}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}

          {syncError && (
            <div role="alert" className="p-3 bg-rose-950/70 border border-rose-500/40 rounded-2xl text-xs text-rose-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{syncError}</span>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="pt-3 border-t border-slate-800 flex items-center justify-between flex-shrink-0">
          <button
            onClick={onClose}
            className="bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold px-4 py-2.5 rounded-xl cursor-pointer"
          >
            Cancel
          </button>

          <button
            onClick={() => {
              void handleConfirmSync();
            }}
            disabled={
              isSyncing ||
              !importResult ||
              importResult.errors.length > 0 ||
              (importResult.added.length === 0 && importResult.updated.length === 0)
            }
            className={`text-xs font-bold px-5 py-2.5 rounded-xl transition-all shadow-md flex items-center space-x-1.5 cursor-pointer ${
              importResult &&
              importResult.errors.length === 0 &&
              (importResult.added.length > 0 || importResult.updated.length > 0) &&
              !isSyncing
                ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-950/40'
                : 'bg-slate-800 text-slate-500 cursor-not-allowed'
            }`}
          >
            <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>
              Sync Data Now ({importResult ? importResult.added.length + importResult.updated.length : 0} Staff)
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
