'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';

export function ApplyMigrationButton({ migrationId, appProjectId }: { migrationId: string; appProjectId: string }) {
  const [loading, setLoading] = useState(false);
  const [confirmedDanger, setConfirmedDanger] = useState(false);
  const router = useRouter();

  async function apply() {
    setLoading(true);
    try {
      // Call a dedicated server action (keeps all engine/db code on the server)
      const { applyMigrationAction } = await import('@/app/actions/migrations');
      await applyMigrationAction(migrationId, confirmedDanger);
      toast.success('Migration applied successfully');
      router.refresh();
    } catch (e: any) {
      if (e.message?.includes('dangerous')) {
        toast.error('Dangerous SQL detected. Check the box to force apply.');
      } else {
        toast.error(e.message || 'Apply failed');
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex items-center gap-3">
      <label className="flex items-center gap-2 text-xs text-[#a1a1aa] cursor-pointer">
        <input
          type="checkbox"
          checked={confirmedDanger}
          onChange={(e) => setConfirmedDanger(e.target.checked)}
        />
        I understand this may be destructive
      </label>
      <button
        onClick={apply}
        disabled={loading}
        className="btn btn-primary text-sm px-4 h-9"
      >
        {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        Review &amp; Apply
      </button>
    </div>
  );
}

