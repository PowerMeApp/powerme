/**
 * "Xuất PDF" through the browser's print dialog (Save as PDF), like the T234 price simulator: no PDF
 * library. `print(fileTitle)` mounts the caller's print-only sheet (`job` is set), waits two frames
 * so React has drawn it, then opens the dialog. The document title becomes `fileTitle` while the
 * dialog is open, so the saved file is named after it; `afterprint` restores the title and clears
 * the job.
 */
import { useEffect, useState } from 'react';

export interface PrintJob {
  title: string;
  at: Date;
}

export function usePrintPdf() {
  const [job, setJob] = useState<PrintJob | null>(null);
  useEffect(() => {
    if (!job) return;
    const previous = document.title;
    document.title = job.title;
    const after = () => {
      document.title = previous;
      setJob(null);
    };
    window.addEventListener('afterprint', after);
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => window.print());
    });
    return () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
      window.removeEventListener('afterprint', after);
      document.title = previous;
    };
  }, [job]);
  return { job, print: (title: string) => setJob({ title, at: new Date() }) };
}
