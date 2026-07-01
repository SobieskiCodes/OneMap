import { useState, useRef, useCallback } from 'react';
import { useUploadCSV, useUploadSQLite, useTestSQLServerConnection, useConnectSQLServer, useGenerateProfiles, useGenerateFakeData } from '../../api/sources';
import type { SQLServerConnectionParams, SQLServerTestResult } from '../../api/sources';

interface ConnectorCard {
    id: string;
    name: string;
    icon: 'file-spreadsheet' | 'database' | 'globe' | 'folder-sync' | 'sparkles';
    active: boolean;
    type: 'file' | 'database' | 'api' | 'generate';
}

const CONNECTORS: ConnectorCard[] = [
    { id: 'csv', name: 'CSV File', icon: 'file-spreadsheet', active: true, type: 'file' },
    { id: 'sqlite', name: 'SQLite', icon: 'database', active: true, type: 'file' },
    { id: 'sqlserver', name: 'SQL Server', icon: 'database', active: true, type: 'database' },
    { id: 'generate', name: 'Generate Data', icon: 'sparkles', active: true, type: 'generate' },
    { id: 'postgresql', name: 'PostgreSQL', icon: 'database', active: false, type: 'database' },
    { id: 'mysql', name: 'MySQL', icon: 'database', active: false, type: 'database' },
    { id: 'oracle', name: 'Oracle', icon: 'database', active: false, type: 'database' },
    { id: 'restapi', name: 'REST API', icon: 'globe', active: false, type: 'api' },
    { id: 'sftp', name: 'SFTP', icon: 'folder-sync', active: false, type: 'file' },
];

function ConnectorIcon({ type, className }: { type: ConnectorCard['icon']; className?: string }) {
    const cn = className || 'w-8 h-8';
    switch (type) {
        case 'file-spreadsheet':
            return (
                <svg className={cn} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M14.5 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V7.5L14.5 2z" />
                    <polyline points="14,2 14,8 20,8" />
                    <line x1="8" y1="13" x2="16" y2="13" />
                    <line x1="8" y1="17" x2="16" y2="17" />
                    <line x1="12" y1="9" x2="12" y2="21" />
                </svg>
            );
        case 'database':
            return (
                <svg className={cn} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                    <ellipse cx="12" cy="5" rx="9" ry="3" />
                    <path d="M3 5v14c0 1.66 4.03 3 9 3s9-1.34 9-3V5" />
                    <path d="M3 12c0 1.66 4.03 3 9 3s9-1.34 9-3" />
                </svg>
            );
        case 'globe':
            return (
                <svg className={cn} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="10" />
                    <path d="M12 2a15.3 15.3 0 014 10 15.3 15.3 0 01-4 10 15.3 15.3 0 01-4-10 15.3 15.3 0 014-10z" />
                    <line x1="2" y1="12" x2="22" y2="12" />
                </svg>
            );
        case 'folder-sync':
            return (
                <svg className={cn} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M9 20H4a2 2 0 01-2-2V5a2 2 0 012-2h3.9a2 2 0 011.69.9l.81 1.2a2 2 0 001.67.9H20a2 2 0 012 2v1" />
                    <path d="M12 10v4h4" />
                    <path d="M12 14a5 5 0 019 3 5 5 0 01-9-3z" />
                    <path d="M21 18v-4h-4" />
                </svg>
            );
        case 'sparkles':
            return (
                <svg className={cn} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M9.937 15.5A2 2 0 008.5 14.063l-6.135-1.582a.5.5 0 010-.962L8.5 9.936A2 2 0 009.937 8.5l1.582-6.135a.5.5 0 01.963 0L14.063 8.5A2 2 0 0015.5 9.937l6.135 1.582a.5.5 0 010 .963L15.5 14.063a2 2 0 00-1.437 1.437l-1.582 6.135a.5.5 0 01-.963 0z" />
                    <path d="M20 3v4" />
                    <path d="M22 5h-4" />
                </svg>
            );
    }
}

interface Props {
    open: boolean;
    onClose: () => void;
}

type Step = 'select' | 'configure';

export function AddDataSourceWizard({ open, onClose }: Props) {
    const [step, setStep] = useState<Step>('select');
    const [selectedConnector, setSelectedConnector] = useState<ConnectorCard | null>(null);
    const [sourceName, setSourceName] = useState('');
    const [selectedFile, setSelectedFile] = useState<File | null>(null);
    const [dragOver, setDragOver] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);

    // Database connection state
    const [dbServer, setDbServer] = useState('');
    const [dbDatabase, setDbDatabase] = useState('');
    const [dbTable, setDbTable] = useState('drug_events');
    const [dbPort, setDbPort] = useState('1433');
    const [testResult, setTestResult] = useState<SQLServerTestResult | null>(null);

    // Auth type
    const [authType, setAuthType] = useState<'sql' | 'azure_ad'>('sql');

    // SQL Auth fields
    const [dbUsername, setDbUsername] = useState('');
    const [dbPassword, setDbPassword] = useState('');

    // Azure AD fields
    const [tenantId, setTenantId] = useState('');
    const [clientId, setClientId] = useState('');
    const [clientSecret, setClientSecret] = useState('');

    // Generate state
    const [selectedProfile, setSelectedProfile] = useState('demo');

    const uploadCSV = useUploadCSV();
    const uploadSQLite = useUploadSQLite();
    const testConnection = useTestSQLServerConnection();
    const connectSQLServer = useConnectSQLServer();
    const { data: profilesData } = useGenerateProfiles();
    const generateFakeData = useGenerateFakeData();

    const isUploading = uploadCSV.isPending || uploadSQLite.isPending || connectSQLServer.isPending || generateFakeData.isPending;
    const isTesting = testConnection.isPending;

    const reset = useCallback(() => {
        setStep('select');
        setSelectedConnector(null);
        setSourceName('');
        setSelectedFile(null);
        setDragOver(false);
        setError(null);
        setDbServer('');
        setDbDatabase('');
        setDbTable('drug_events');
        setDbPort('1433');
        setTestResult(null);
        setAuthType('sql');
        setDbUsername('');
        setDbPassword('');
        setTenantId('');
        setClientId('');
        setClientSecret('');
        setSelectedProfile('demo');
        uploadCSV.reset();
        uploadSQLite.reset();
        testConnection.reset();
        connectSQLServer.reset();
        generateFakeData.reset();
    }, [uploadCSV, uploadSQLite, testConnection, connectSQLServer, generateFakeData]);

    const handleClose = () => {
        if (isUploading || isTesting) return;
        reset();
        onClose();
    };

    const handleSelectConnector = (connector: ConnectorCard) => {
        if (!connector.active) return;
        setSelectedConnector(connector);
        setStep('configure');
        setError(null);
    };

    const handleBack = () => {
        setStep('select');
        setSelectedConnector(null);
        setSourceName('');
        setSelectedFile(null);
        setError(null);
        setTestResult(null);
    };

    const acceptedExtensions = selectedConnector?.id === 'csv' ? '.csv' : '.db,.sqlite';

    const validateFile = (file: File): boolean => {
        const name = file.name.toLowerCase();
        if (selectedConnector?.id === 'csv') {
            return name.endsWith('.csv');
        }
        return name.endsWith('.db') || name.endsWith('.sqlite');
    };

    const handleFileSelect = (file: File) => {
        if (!validateFile(file)) {
            setError(
                selectedConnector?.id === 'csv'
                    ? 'Please select a .csv file'
                    : 'Please select a .db or .sqlite file'
            );
            return;
        }
        setError(null);
        setSelectedFile(file);
        if (!sourceName) {
            const nameWithoutExt = file.name.replace(/\.[^.]+$/, '');
            setSourceName(nameWithoutExt);
        }
    };

    const handleDrop = (e: React.DragEvent) => {
        e.preventDefault();
        setDragOver(false);
        const file = e.dataTransfer.files[0];
        if (file) handleFileSelect(file);
    };

    const handleDragOver = (e: React.DragEvent) => {
        e.preventDefault();
        setDragOver(true);
    };

    const handleDragLeave = (e: React.DragEvent) => {
        e.preventDefault();
        setDragOver(false);
    };

    const getConnectionParams = (): SQLServerConnectionParams => {
        const base = {
            name: sourceName.trim(),
            server: dbServer.trim(),
            database: dbDatabase.trim(),
            table: dbTable.trim(),
            port: parseInt(dbPort) || 1433,
            auth_type: authType,
        };

        if (authType === 'sql') {
            return {
                ...base,
                username: dbUsername.trim(),
                password: dbPassword,
            };
        } else {
            return {
                ...base,
                tenant_id: tenantId.trim(),
                client_id: clientId.trim(),
                client_secret: clientSecret,
            };
        }
    };

    const handleTestConnection = () => {
        if (!dbServer || !dbDatabase || !dbTable) {
            setError('Please fill in server, database, and table name');
            return;
        }

        if (authType === 'sql' && (!dbUsername || !dbPassword)) {
            setError('Please fill in username and password');
            return;
        }

        if (authType === 'azure_ad' && (!tenantId || !clientId || !clientSecret)) {
            setError('Please fill in tenant ID, client ID, and client secret');
            return;
        }

        setError(null);
        setTestResult(null);

        testConnection.mutate(getConnectionParams(), {
            onSuccess: (result) => {
                setTestResult(result);
                if (!result.ready_to_import) {
                    setError(`Missing required columns: ${result.missing_columns.join(', ')}`);
                }
            },
            onError: (err) => {
                setError(err.message);
            },
        });
    };

    const handleImport = () => {
        setError(null);

        if (selectedConnector?.type === 'file') {
            if (!selectedFile || !sourceName.trim()) return;

            const mutation = selectedConnector.id === 'csv' ? uploadCSV : uploadSQLite;
            mutation.mutate(
                { name: sourceName.trim(), file: selectedFile },
                {
                    onSuccess: () => {
                        reset();
                        onClose();
                    },
                    onError: (err) => {
                        setError(err.message);
                    },
                }
            );
        } else if (selectedConnector?.id === 'sqlserver') {
            if (!sourceName.trim()) {
                setError('Please enter a source name');
                return;
            }

            connectSQLServer.mutate(getConnectionParams(), {
                onSuccess: () => {
                    reset();
                    onClose();
                },
                onError: (err) => {
                    setError(err.message);
                },
            });
        } else if (selectedConnector?.type === 'generate') {
            generateFakeData.mutate(
                { profile: selectedProfile, name: sourceName.trim() || undefined },
                {
                    onSuccess: () => {
                        reset();
                        onClose();
                    },
                    onError: (err) => {
                        setError(err.message);
                    },
                }
            );
        }
    };

    const canImport = () => {
        if (selectedConnector?.type === 'file') {
            return selectedFile && sourceName.trim();
        }
        if (selectedConnector?.id === 'sqlserver') {
            return sourceName.trim() && testResult?.ready_to_import;
        }
        if (selectedConnector?.type === 'generate') {
            return selectedProfile;
        }
        return false;
    };

    if (!open) return null;

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center">
            {/* Backdrop */}
            <div
                className="absolute inset-0 bg-black/60 backdrop-blur-sm"
                onClick={handleClose}
            />

            {/* Modal */}
            <div className="relative w-full max-w-2xl mx-4 bg-slate-900 border border-slate-700/50 rounded-2xl shadow-2xl shadow-black/50 overflow-hidden">
                {/* Header */}
                <div className="flex items-center justify-between px-6 py-4 border-b border-slate-700/50">
                    <div className="flex items-center gap-3">
                        {step === 'configure' && (
                            <button
                                onClick={handleBack}
                                disabled={isUploading || isTesting}
                                className="w-8 h-8 flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-slate-700/50 transition-colors disabled:opacity-50"
                            >
                                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M19 12H5" />
                                    <path d="M12 19l-7-7 7-7" />
                                </svg>
                            </button>
                        )}
                        <h2 className="text-lg font-semibold text-white">
                            {step === 'select' ? 'Add Data Source' : `Configure ${selectedConnector?.name}`}
                        </h2>
                    </div>
                    <button
                        onClick={handleClose}
                        disabled={isUploading || isTesting}
                        className="w-8 h-8 flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-slate-700/50 transition-colors disabled:opacity-50"
                    >
                        <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <line x1="18" y1="6" x2="6" y2="18" />
                            <line x1="6" y1="6" x2="18" y2="18" />
                        </svg>
                    </button>
                </div>

                {/* Body */}
                <div className="p-6">
                    {step === 'select' ? (
                        <>
                            <p className="text-sm text-slate-400 mb-5">Select a connector to import data from.</p>
                            <div className="grid grid-cols-4 gap-3">
                                {CONNECTORS.map((connector) => (
                                    <button
                                        key={connector.id}
                                        onClick={() => handleSelectConnector(connector)}
                                        disabled={!connector.active}
                                        className={`relative flex flex-col items-center gap-2 p-4 rounded-xl border transition-all ${
                                            connector.active
                                                ? 'border-slate-700/50 bg-slate-800/50 hover:border-blue-500/50 hover:bg-slate-800 cursor-pointer text-white'
                                                : 'border-slate-800/50 bg-slate-800/20 cursor-not-allowed text-slate-600'
                                        }`}
                                    >
                                        <ConnectorIcon type={connector.icon} className={`w-8 h-8 ${connector.active ? '' : 'opacity-40'}`} />
                                        <span className={`text-xs font-medium ${connector.active ? '' : 'text-slate-600'}`}>
                                            {connector.name}
                                        </span>
                                        {!connector.active && (
                                            <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider bg-slate-700/50 text-slate-500 rounded-full">
                                                Soon
                                            </span>
                                        )}
                                    </button>
                                ))}
                            </div>
                        </>
                    ) : selectedConnector?.type === 'file' ? (
                        /* File Upload Form (CSV, SQLite) */
                        <div className="space-y-5">
                            {/* Source name */}
                            <div>
                                <label className="block text-sm font-medium text-slate-300 mb-1.5">
                                    Source Name
                                </label>
                                <input
                                    type="text"
                                    value={sourceName}
                                    onChange={(e) => setSourceName(e.target.value)}
                                    placeholder="Enter a name for this data source..."
                                    disabled={isUploading}
                                    className="w-full px-3 py-2.5 bg-slate-800 border border-slate-700 rounded-lg text-sm text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 transition-colors disabled:opacity-50"
                                />
                            </div>

                            {/* File drop zone */}
                            <div>
                                <label className="block text-sm font-medium text-slate-300 mb-1.5">
                                    File
                                </label>
                                <div
                                    onDrop={handleDrop}
                                    onDragOver={handleDragOver}
                                    onDragLeave={handleDragLeave}
                                    onClick={() => !isUploading && fileInputRef.current?.click()}
                                    className={`relative flex flex-col items-center justify-center gap-2 p-8 border-2 border-dashed rounded-xl cursor-pointer transition-all ${
                                        dragOver
                                            ? 'border-blue-500 bg-blue-500/10'
                                            : selectedFile
                                                ? 'border-green-500/50 bg-green-500/5'
                                                : 'border-slate-700 bg-slate-800/30 hover:border-slate-600'
                                    } ${isUploading ? 'pointer-events-none opacity-50' : ''}`}
                                >
                                    <input
                                        ref={fileInputRef}
                                        type="file"
                                        accept={acceptedExtensions}
                                        onChange={(e) => {
                                            const file = e.target.files?.[0];
                                            if (file) handleFileSelect(file);
                                        }}
                                        className="hidden"
                                    />
                                    {selectedFile ? (
                                        <>
                                            <div className="w-10 h-10 rounded-full bg-green-500/20 flex items-center justify-center">
                                                <svg className="w-5 h-5 text-green-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                                    <polyline points="20,6 9,17 4,12" />
                                                </svg>
                                            </div>
                                            <span className="text-sm text-white font-medium">{selectedFile.name}</span>
                                            <span className="text-xs text-slate-500">
                                                {(selectedFile.size / 1024).toFixed(1)} KB — Click or drop to replace
                                            </span>
                                        </>
                                    ) : (
                                        <>
                                            <div className="w-10 h-10 rounded-full bg-slate-700/50 flex items-center justify-center">
                                                <svg className="w-5 h-5 text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                                    <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" />
                                                    <polyline points="17,8 12,3 7,8" />
                                                    <line x1="12" y1="3" x2="12" y2="15" />
                                                </svg>
                                            </div>
                                            <span className="text-sm text-slate-400">
                                                Drag & drop a file here, or click to browse
                                            </span>
                                            <span className="text-xs text-slate-600">
                                                Accepts {selectedConnector?.id === 'csv' ? '.csv' : '.db, .sqlite'} files
                                            </span>
                                        </>
                                    )}
                                </div>
                            </div>

                            {/* Error message */}
                            {error && (
                                <div className="px-3 py-2 bg-red-500/10 border border-red-500/30 rounded-lg text-sm text-red-400">
                                    {error}
                                </div>
                            )}

                            {/* Import button */}
                            <button
                                onClick={handleImport}
                                disabled={!selectedFile || !sourceName.trim() || isUploading}
                                className="w-full px-4 py-2.5 bg-blue-600 hover:bg-blue-500 disabled:bg-slate-700 disabled:text-slate-500 disabled:cursor-not-allowed text-white text-sm font-medium rounded-lg transition-colors flex items-center justify-center gap-2"
                            >
                                {isUploading ? (
                                    <>
                                        <svg className="w-4 h-4 animate-spin" viewBox="0 0 24 24" fill="none">
                                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                                        </svg>
                                        Importing...
                                    </>
                                ) : (
                                    'Import'
                                )}
                            </button>
                        </div>
                    ) : selectedConnector?.id === 'sqlserver' ? (
                        /* SQL Server Connection Form */
                        <div className="space-y-4">
                            {/* Source name */}
                            <div>
                                <label className="block text-sm font-medium text-slate-300 mb-1.5">
                                    Source Name
                                </label>
                                <input
                                    type="text"
                                    value={sourceName}
                                    onChange={(e) => setSourceName(e.target.value)}
                                    placeholder="My Azure SQL Database"
                                    disabled={isUploading || isTesting}
                                    className="w-full px-3 py-2.5 bg-slate-800 border border-slate-700 rounded-lg text-sm text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 transition-colors disabled:opacity-50"
                                />
                            </div>

                            {/* Server and Port */}
                            <div className="grid grid-cols-3 gap-3">
                                <div className="col-span-2">
                                    <label className="block text-sm font-medium text-slate-300 mb-1.5">
                                        Server
                                    </label>
                                    <input
                                        type="text"
                                        value={dbServer}
                                        onChange={(e) => setDbServer(e.target.value)}
                                        placeholder="myserver.database.windows.net"
                                        disabled={isUploading || isTesting}
                                        className="w-full px-3 py-2.5 bg-slate-800 border border-slate-700 rounded-lg text-sm text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 transition-colors disabled:opacity-50"
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm font-medium text-slate-300 mb-1.5">
                                        Port
                                    </label>
                                    <input
                                        type="text"
                                        value={dbPort}
                                        onChange={(e) => setDbPort(e.target.value)}
                                        placeholder="1433"
                                        disabled={isUploading || isTesting}
                                        className="w-full px-3 py-2.5 bg-slate-800 border border-slate-700 rounded-lg text-sm text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 transition-colors disabled:opacity-50"
                                    />
                                </div>
                            </div>

                            {/* Database */}
                            <div>
                                <label className="block text-sm font-medium text-slate-300 mb-1.5">
                                    Database
                                </label>
                                <input
                                    type="text"
                                    value={dbDatabase}
                                    onChange={(e) => setDbDatabase(e.target.value)}
                                    placeholder="onemap"
                                    disabled={isUploading || isTesting}
                                    className="w-full px-3 py-2.5 bg-slate-800 border border-slate-700 rounded-lg text-sm text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 transition-colors disabled:opacity-50"
                                />
                            </div>

                            {/* Auth Type Toggle */}
                            <div>
                                <label className="block text-sm font-medium text-slate-300 mb-1.5">
                                    Authentication
                                </label>
                                <div className="flex gap-2">
                                    <button
                                        type="button"
                                        onClick={() => setAuthType('sql')}
                                        disabled={isUploading || isTesting}
                                        className={`flex-1 px-3 py-2 text-sm font-medium rounded-lg border transition-colors ${
                                            authType === 'sql'
                                                ? 'bg-blue-600 border-blue-500 text-white'
                                                : 'bg-slate-800 border-slate-700 text-slate-400 hover:border-slate-600'
                                        }`}
                                    >
                                        SQL Login
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setAuthType('azure_ad')}
                                        disabled={isUploading || isTesting}
                                        className={`flex-1 px-3 py-2 text-sm font-medium rounded-lg border transition-colors ${
                                            authType === 'azure_ad'
                                                ? 'bg-blue-600 border-blue-500 text-white'
                                                : 'bg-slate-800 border-slate-700 text-slate-400 hover:border-slate-600'
                                        }`}
                                    >
                                        Azure AD (Service Principal)
                                    </button>
                                </div>
                            </div>

                            {/* SQL Auth Fields */}
                            {authType === 'sql' && (
                                <div className="grid grid-cols-2 gap-3">
                                    <div>
                                        <label className="block text-sm font-medium text-slate-300 mb-1.5">
                                            Username
                                        </label>
                                        <input
                                            type="text"
                                            value={dbUsername}
                                            onChange={(e) => setDbUsername(e.target.value)}
                                            placeholder="admin"
                                            disabled={isUploading || isTesting}
                                            className="w-full px-3 py-2.5 bg-slate-800 border border-slate-700 rounded-lg text-sm text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 transition-colors disabled:opacity-50"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-sm font-medium text-slate-300 mb-1.5">
                                            Password
                                        </label>
                                        <input
                                            type="password"
                                            value={dbPassword}
                                            onChange={(e) => setDbPassword(e.target.value)}
                                            placeholder="••••••••"
                                            disabled={isUploading || isTesting}
                                            className="w-full px-3 py-2.5 bg-slate-800 border border-slate-700 rounded-lg text-sm text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 transition-colors disabled:opacity-50"
                                        />
                                    </div>
                                </div>
                            )}

                            {/* Azure AD Fields */}
                            {authType === 'azure_ad' && (
                                <div className="space-y-3">
                                    <div>
                                        <label className="block text-sm font-medium text-slate-300 mb-1.5">
                                            Tenant ID
                                        </label>
                                        <input
                                            type="text"
                                            value={tenantId}
                                            onChange={(e) => setTenantId(e.target.value)}
                                            placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                                            disabled={isUploading || isTesting}
                                            className="w-full px-3 py-2.5 bg-slate-800 border border-slate-700 rounded-lg text-sm text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 transition-colors disabled:opacity-50"
                                        />
                                    </div>
                                    <div className="grid grid-cols-2 gap-3">
                                        <div>
                                            <label className="block text-sm font-medium text-slate-300 mb-1.5">
                                                Client ID
                                            </label>
                                            <input
                                                type="text"
                                                value={clientId}
                                                onChange={(e) => setClientId(e.target.value)}
                                                placeholder="App registration client ID"
                                                disabled={isUploading || isTesting}
                                                className="w-full px-3 py-2.5 bg-slate-800 border border-slate-700 rounded-lg text-sm text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 transition-colors disabled:opacity-50"
                                            />
                                        </div>
                                        <div>
                                            <label className="block text-sm font-medium text-slate-300 mb-1.5">
                                                Client Secret
                                            </label>
                                            <input
                                                type="password"
                                                value={clientSecret}
                                                onChange={(e) => setClientSecret(e.target.value)}
                                                placeholder="••••••••"
                                                disabled={isUploading || isTesting}
                                                className="w-full px-3 py-2.5 bg-slate-800 border border-slate-700 rounded-lg text-sm text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 transition-colors disabled:opacity-50"
                                            />
                                        </div>
                                    </div>
                                    <p className="text-xs text-slate-500">
                                        Create an App Registration in Azure AD, add a client secret, and grant it access to your SQL database.
                                    </p>
                                </div>
                            )}

                            {/* Table */}
                            <div>
                                <label className="block text-sm font-medium text-slate-300 mb-1.5">
                                    Table Name
                                </label>
                                <input
                                    type="text"
                                    value={dbTable}
                                    onChange={(e) => setDbTable(e.target.value)}
                                    placeholder="drug_events"
                                    disabled={isUploading || isTesting}
                                    className="w-full px-3 py-2.5 bg-slate-800 border border-slate-700 rounded-lg text-sm text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 transition-colors disabled:opacity-50"
                                />
                                <p className="mt-1 text-xs text-slate-500">
                                    Table must have columns: ndc_code, drug_name, manufacturer, event_type, entity_name, entity_type, latitude, longitude, event_date
                                </p>
                            </div>

                            {/* Test result */}
                            {testResult && (
                                <div className={`px-3 py-2 rounded-lg text-sm ${
                                    testResult.ready_to_import
                                        ? 'bg-green-500/10 border border-green-500/30 text-green-400'
                                        : 'bg-yellow-500/10 border border-yellow-500/30 text-yellow-400'
                                }`}>
                                    <div className="font-medium">{testResult.message}</div>
                                    <div className="text-xs mt-1 opacity-80">
                                        Found {testResult.row_count.toLocaleString()} rows with columns: {testResult.columns.join(', ')}
                                    </div>
                                </div>
                            )}

                            {/* Error message */}
                            {error && (
                                <div className="px-3 py-2 bg-red-500/10 border border-red-500/30 rounded-lg text-sm text-red-400">
                                    {error}
                                </div>
                            )}

                            {/* Buttons */}
                            <div className="flex gap-3">
                                <button
                                    onClick={handleTestConnection}
                                    disabled={
                                        !dbServer || !dbDatabase || !dbTable || isTesting || isUploading ||
                                        (authType === 'sql' && (!dbUsername || !dbPassword)) ||
                                        (authType === 'azure_ad' && (!tenantId || !clientId || !clientSecret))
                                    }
                                    className="flex-1 px-4 py-2.5 bg-slate-700 hover:bg-slate-600 disabled:bg-slate-800 disabled:text-slate-600 disabled:cursor-not-allowed text-white text-sm font-medium rounded-lg transition-colors flex items-center justify-center gap-2"
                                >
                                    {isTesting ? (
                                        <>
                                            <svg className="w-4 h-4 animate-spin" viewBox="0 0 24 24" fill="none">
                                                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                                            </svg>
                                            Testing...
                                        </>
                                    ) : (
                                        'Test Connection'
                                    )}
                                </button>
                                <button
                                    onClick={handleImport}
                                    disabled={!canImport() || isUploading}
                                    className="flex-1 px-4 py-2.5 bg-blue-600 hover:bg-blue-500 disabled:bg-slate-700 disabled:text-slate-500 disabled:cursor-not-allowed text-white text-sm font-medium rounded-lg transition-colors flex items-center justify-center gap-2"
                                >
                                    {isUploading ? (
                                        <>
                                            <svg className="w-4 h-4 animate-spin" viewBox="0 0 24 24" fill="none">
                                                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                                            </svg>
                                            Importing...
                                        </>
                                    ) : (
                                        'Import Data'
                                    )}
                                </button>
                            </div>
                        </div>
                    ) : selectedConnector?.type === 'generate' ? (
                        /* Generate Test Data Form */
                        <div className="space-y-5">
                            {/* Optional source name */}
                            <div>
                                <label className="block text-sm font-medium text-slate-300 mb-1.5">
                                    Source Name <span className="text-slate-500 font-normal">(optional)</span>
                                </label>
                                <input
                                    type="text"
                                    value={sourceName}
                                    onChange={(e) => setSourceName(e.target.value)}
                                    placeholder="Auto-generated based on profile..."
                                    disabled={isUploading}
                                    className="w-full px-3 py-2.5 bg-slate-800 border border-slate-700 rounded-lg text-sm text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 transition-colors disabled:opacity-50"
                                />
                            </div>

                            {/* Profile selection */}
                            <div>
                                <label className="block text-sm font-medium text-slate-300 mb-1.5">
                                    Data Profile
                                </label>
                                <div className="space-y-2">
                                    {profilesData?.profiles.map((profile) => (
                                        <button
                                            key={profile.profile}
                                            type="button"
                                            onClick={() => setSelectedProfile(profile.profile)}
                                            disabled={isUploading}
                                            className={`w-full px-4 py-3 text-left rounded-lg border transition-all ${
                                                selectedProfile === profile.profile
                                                    ? 'bg-blue-600/20 border-blue-500/50 ring-1 ring-blue-500/30'
                                                    : 'bg-slate-800/50 border-slate-700 hover:border-slate-600'
                                            }`}
                                        >
                                            <div className="flex items-center justify-between">
                                                <span className={`font-medium ${selectedProfile === profile.profile ? 'text-blue-300' : 'text-slate-200'}`}>
                                                    {profile.profile.charAt(0).toUpperCase() + profile.profile.slice(1)}
                                                </span>
                                                <span className={`text-sm ${selectedProfile === profile.profile ? 'text-blue-400' : 'text-slate-400'}`}>
                                                    ~{profile.target_events.toLocaleString()} events
                                                </span>
                                            </div>
                                            <p className="text-xs text-slate-500 mt-1">
                                                {profile.start_date} to {profile.end_date}
                                            </p>
                                        </button>
                                    ))}
                                </div>
                            </div>

                            <div className="px-3 py-2.5 bg-amber-500/10 border border-amber-500/20 rounded-lg">
                                <p className="text-xs text-amber-400/80">
                                    This creates synthetic pharmaceutical supply chain events for testing.
                                    The generated data source can be toggled on/off or deleted like any other source.
                                </p>
                            </div>

                            {/* Error message */}
                            {error && (
                                <div className="px-3 py-2 bg-red-500/10 border border-red-500/30 rounded-lg text-sm text-red-400">
                                    {error}
                                </div>
                            )}

                            {/* Generate button */}
                            <button
                                onClick={handleImport}
                                disabled={!canImport() || isUploading}
                                className="w-full px-4 py-2.5 bg-blue-600 hover:bg-blue-500 disabled:bg-slate-700 disabled:text-slate-500 disabled:cursor-not-allowed text-white text-sm font-medium rounded-lg transition-colors flex items-center justify-center gap-2"
                            >
                                {isUploading ? (
                                    <>
                                        <svg className="w-4 h-4 animate-spin" viewBox="0 0 24 24" fill="none">
                                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                                        </svg>
                                        Generating...
                                    </>
                                ) : (
                                    'Generate Data'
                                )}
                            </button>
                        </div>
                    ) : null}
                </div>
            </div>
        </div>
    );
}
