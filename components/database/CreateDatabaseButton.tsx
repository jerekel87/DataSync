'use client';

import { useState } from 'react';
import { createDatabaseForProject, getDatabaseForProject } from '@/app/actions/database';
import { useRouter } from 'next/navigation';
import { Loader2, Database, Play, Pause } from 'lucide-react';
import { toast } from 'sonner';

interface Props {
  appProjectId: string;
  currentStatus?: string | null;
  onStatusChange?: () => void;
}

export function CreateDatabaseButton({ appProjectId, currentStatus, onStatusChange }: Props) {
  const [loading, setLoading] = useState(false);
  const router = useRouter();

  const status = currentStatus || 'not_created';

  async function handleCreate() {
    setLoading(true);
    try {
      const res = await createDatabaseForProject(appProjectId);
      if (res.success) {
        toast.success(res.alreadyExisted ? 'Database already exists' : 'Database created successfully');
        onStatusChange?.();
        router.refresh();
      } else {
        toast.error('Provisioning failed: ' + (res.error || 'Unknown error'));
      }
    } catch (e: any) {
      toast.error(e.message || 'Failed to create database');
    } finally {
      setLoading(false);
    }
  }

  async function handlePauseResume() {
    setLoading(true);
    try {
      const inst = await getDatabaseForProject(appProjectId);
      if (!inst) return;

      if (inst.status === 'paused') {
        await (await import('@/app/actions/database')).resumeDatabase(inst.id);
        toast.success('Database resumed');
      } else {
        await (await import('@/app/actions/database')).pauseDatabase(inst.id);
        toast.success('Database paused (compute suspended)');
      }
      onStatusChange?.();
      router.refresh();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  }

  if (status === 'active' || status === 'paused') {
    return (
      <div className="flex items-center gap-3">
        <div className={`badge ${status === 'active' ? 'badge-active' : 'badge-paused'}`}>
          {status.toUpperCase()}
        </div>
        <button
          onClick={handlePauseResume}
          disabled={loading}
          className="btn btn-secondary flex items-center gap-2"
        >
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : status === 'paused' ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
          {status === 'paused' ? 'Resume' : 'Pause Compute'}
        </button>
        <button
          onClick={() => router.push(`/projects/${appProjectId}/database`)}
          className="btn btn-primary flex items-center gap-2"
        >
          <Database className="h-4 w-4" />
          Open Database Dashboard
        </button>
      </div>
    );
  }

  if (status === 'provisioning') {
    return (
      <button disabled className="btn btn-secondary flex items-center gap-2">
        <Loader2 className="h-4 w-4 animate-spin" />
        Provisioning...
      </button>
    );
  }

  if (status === 'error') {
    return (
      <div className="flex items-center gap-3">
        <div className="badge badge-error">ERROR</div>
        <button onClick={handleCreate} disabled={loading} className="btn btn-danger">
          Retry Create Database
        </button>
      </div>
    );
  }

  return (
    <button
      onClick={handleCreate}
      disabled={loading}
      className="btn btn-primary flex items-center gap-2 text-base font-semibold"
    >
      {loading ? <Loader2 className="h-5 w-5 animate-spin" /> : <Database className="h-5 w-5" />}
      {loading ? 'Creating Database...' : 'Create Database'}
    </button>
  );
}
