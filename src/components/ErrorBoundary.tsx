import React from 'react';
import { readStoredLanguage } from '../i18n/I18nContext.tsx';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, errorMessage: error.message || (readStoredLanguage() === 'en' ? 'An unexpected error occurred' : 'حدث خطأ غير متوقع') };
  }

  render() {
    if (this.state.hasError) {
      const isEn = readStoredLanguage() === 'en';
      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6" dir={isEn ? 'ltr' : 'rtl'}>
          <div className="max-w-lg w-full rounded-xl border border-red-200 bg-white p-6">
            <h2 className="text-lg font-bold text-red-700">
              {isEn ? 'Unable to complete operation' : 'تعذر إتمام العملية'}
            </h2>
            <p className="mt-2 text-sm text-slate-700 break-words font-mono-num">{this.state.errorMessage}</p>
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, errorMessage: '' })}
              className="mt-4 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 cursor-pointer"
            >
              {isEn ? 'Try Again' : 'إعادة المحاولة'}
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
