import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { slugifyPlace } from '../../lib/destinationCover';
import { clearDestinationProfileCache } from '../../lib/destination-profiles';
import NoticeCallout from '../NoticeCallout';
import EmptyState from '../EmptyState';

type ProfileRow = {
  slug: string;
  kind: 'country' | 'region' | 'city';
  label: string;
  parent_slug: string | null;
  cover_image_url: string | null;
  description: string | null;
  seo_title: string | null;
  seo_description: string | null;
};

const EMPTY_FORM: ProfileRow = {
  slug: '',
  kind: 'city',
  label: '',
  parent_slug: '',
  cover_image_url: '',
  description: '',
  seo_title: '',
  seo_description: '',
};

function storagePathFromPublicUrl(url: string | null | undefined): string | null {
  const raw = url?.trim() || '';
  const marker = '/destination-covers/';
  const index = raw.indexOf(marker);
  if (index < 0) return null;
  return decodeURIComponent(raw.slice(index + marker.length).split('?')[0] || '');
}

export default function AdminDestinationsPanel() {
  const [rows, setRows] = useState<ProfileRow[]>([]);
  const [form, setForm] = useState<ProfileRow>(EMPTY_FORM);
  const [kindFilter, setKindFilter] = useState<'all' | ProfileRow['kind']>('all');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!supabase) {
      setError('Destinations are unavailable right now.');
      return;
    }
    setLoading(true);
    setError(null);
    const { data, error: loadError } = await supabase
      .from('destination_profiles')
      .select('slug,kind,label,parent_slug,cover_image_url,description,seo_title,seo_description')
      .order('kind')
      .order('label');
    setLoading(false);
    if (loadError) {
      setError(loadError.message);
      return;
    }
    setRows((data ?? []) as ProfileRow[]);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const visibleRows = useMemo(
    () => (kindFilter === 'all' ? rows : rows.filter((row) => row.kind === kindFilter)),
    [rows, kindFilter]
  );

  const save = async () => {
    const slug = slugifyPlace(form.slug || form.label);
    if (!slug || !form.label.trim()) {
      setError('Add a destination name before saving.');
      return;
    }
    if (!supabase) {
      setError('Destinations are unavailable right now.');
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    const { error: saveError } = await supabase.from('destination_profiles').upsert({
      slug,
      kind: form.kind,
      label: form.label.trim(),
      parent_slug: form.parent_slug?.trim() ? slugifyPlace(form.parent_slug) : null,
      cover_image_url: form.cover_image_url?.trim() || null,
      description: form.description?.trim() || null,
      seo_title: form.seo_title?.trim() || null,
      seo_description: form.seo_description?.trim() || null,
      updated_at: new Date().toISOString(),
    });
    setSaving(false);
    if (saveError) {
      setError(saveError.message);
      return;
    }
    clearDestinationProfileCache();
    setNotice('Destination saved.');
    setForm(EMPTY_FORM);
    await load();
  };

  const uploadCover = async (file: File) => {
    const slug = slugifyPlace(form.slug || form.label);
    if (!slug) {
      setError('Add a destination name before uploading a cover.');
      return;
    }
    if (!supabase) {
      setError('Destinations are unavailable right now.');
      return;
    }
    setUploading(true);
    setError(null);
    const ext = file.name.split('.').pop()?.toLowerCase() || 'jpg';
    const path = `covers/${slug}/${Date.now()}.${ext}`;
    const previousPath = storagePathFromPublicUrl(form.cover_image_url);
    const { error: uploadError } = await supabase.storage.from('destination-covers').upload(path, file, {
      upsert: true,
      contentType: file.type || 'image/jpeg',
    });
    if (uploadError) {
      setUploading(false);
      setError(uploadError.message);
      return;
    }
    const { data } = supabase.storage.from('destination-covers').getPublicUrl(path);
    setForm((current) => ({ ...current, slug, cover_image_url: data.publicUrl }));
    if (previousPath && previousPath !== path) {
      await supabase.storage.from('destination-covers').remove([previousPath]);
    }
    setUploading(false);
    setNotice('Cover uploaded. Save the destination to publish it.');
  };

  const removeCover = async () => {
    if (!supabase) {
      setError('Destinations are unavailable right now.');
      return;
    }
    const previousPath = storagePathFromPublicUrl(form.cover_image_url);
    if (previousPath) {
      const { error: removeError } = await supabase.storage.from('destination-covers').remove([previousPath]);
      if (removeError) {
        setError(removeError.message);
        return;
      }
    }
    setForm((current) => ({ ...current, cover_image_url: '' }));
    setNotice('Cover removed. Save the destination to publish the change.');
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-ink-muted">
          Manage country, region, and city covers independently. Listing photos stay a fallback.
        </p>
        <button type="button" className="tv-btn-ghost inline-flex items-center gap-2" onClick={() => void load()}>
          <RefreshCw className="h-4 w-4" aria-hidden />
          Refresh
        </button>
      </div>
      {error ? <NoticeCallout title="Could not save destination" tone="danger">{error}</NoticeCallout> : null}
      {notice ? <NoticeCallout title="Destination updated" tone="success">{notice}</NoticeCallout> : null}
      <div className="grid gap-3 rounded-2xl bg-white p-4 ring-1 ring-black/[0.06] sm:grid-cols-2">
        <label className="text-sm">
          Name
          <input
            className="mt-1 w-full rounded-lg border border-black/10 px-3 py-2"
            value={form.label}
            onChange={(event) => setForm((current) => ({ ...current, label: event.target.value }))}
          />
        </label>
        <label className="text-sm">
          Type
          <select
            className="mt-1 w-full rounded-lg border border-black/10 px-3 py-2"
            value={form.kind}
            onChange={(event) =>
              setForm((current) => ({ ...current, kind: event.target.value as ProfileRow['kind'] }))
            }
          >
            <option value="country">Country</option>
            <option value="region">Region</option>
            <option value="city">City</option>
          </select>
        </label>
        <label className="text-sm">
          Parent slug
          <input
            className="mt-1 w-full rounded-lg border border-black/10 px-3 py-2"
            value={form.parent_slug ?? ''}
            onChange={(event) => setForm((current) => ({ ...current, parent_slug: event.target.value }))}
          />
        </label>
        <label className="text-sm">
          Cover image URL
          <input
            className="mt-1 w-full rounded-lg border border-black/10 px-3 py-2"
            value={form.cover_image_url ?? ''}
            onChange={(event) => setForm((current) => ({ ...current, cover_image_url: event.target.value }))}
          />
        </label>
        <div className="sm:col-span-2">
          <p className="text-sm">Cover preview</p>
          <div className="mt-2 overflow-hidden rounded-xl bg-slate-100 ring-1 ring-black/[0.06]">
            {form.cover_image_url ? (
              <img
                src={form.cover_image_url}
                alt={`${form.label || 'Destination'} cover preview`}
                className="aspect-[16/10] w-full max-w-xl object-cover"
              />
            ) : (
              <div className="flex aspect-[16/10] w-full max-w-xl items-center justify-center bg-[linear-gradient(145deg,#0b3d88_0%,#003580_52%,#0c4a8a_100%)] text-sm font-medium text-white/90">
                Neutral fallback until a cover is uploaded
              </div>
            )}
          </div>
        </div>
        <label className="text-sm sm:col-span-2">
          Upload or replace cover
          <input
            className="mt-1 block w-full text-sm"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            disabled={uploading}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void uploadCover(file);
              event.currentTarget.value = '';
            }}
          />
        </label>
        <div className="flex flex-wrap gap-2 sm:col-span-2">
          <button
            type="button"
            className="tv-btn-ghost"
            disabled={!form.cover_image_url || uploading}
            onClick={() => void removeCover()}
          >
            Remove cover
          </button>
        </div>
        <label className="text-sm sm:col-span-2">
          Description
          <textarea
            className="mt-1 w-full rounded-lg border border-black/10 px-3 py-2"
            rows={3}
            value={form.description ?? ''}
            onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))}
          />
        </label>
        <label className="text-sm">
          SEO title
          <input
            className="mt-1 w-full rounded-lg border border-black/10 px-3 py-2"
            value={form.seo_title ?? ''}
            onChange={(event) => setForm((current) => ({ ...current, seo_title: event.target.value }))}
          />
        </label>
        <label className="text-sm">
          SEO description
          <input
            className="mt-1 w-full rounded-lg border border-black/10 px-3 py-2"
            value={form.seo_description ?? ''}
            onChange={(event) => setForm((current) => ({ ...current, seo_description: event.target.value }))}
          />
        </label>
        <div className="sm:col-span-2">
          <button type="button" className="tv-btn-primary" disabled={saving} onClick={() => void save()}>
            {saving ? 'Saving…' : 'Save destination'}
          </button>
        </div>
      </div>
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Destination types">
        {(['all', 'country', 'region', 'city'] as const).map((kind) => (
          <button
            key={kind}
            type="button"
            role="tab"
            aria-selected={kindFilter === kind}
            className={`tv-btn-ghost ${kindFilter === kind ? 'bg-finland/10 text-finland' : ''}`}
            onClick={() => setKindFilter(kind)}
          >
            {kind === 'all' ? 'All' : kind[0].toUpperCase() + kind.slice(1)}
          </button>
        ))}
      </div>
      {loading ? (
        <div className="flex items-center gap-2 text-sm text-ink-muted">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          Loading destinations
        </div>
      ) : visibleRows.length === 0 ? (
        <EmptyState title="No destination profiles yet" body="Add a country, region, or city to manage its cover and SEO." />
      ) : (
        <ul className="divide-y divide-black/[0.06] rounded-2xl bg-white ring-1 ring-black/[0.06]">
          {visibleRows.map((row) => (
            <li key={row.slug} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="flex min-w-0 items-center gap-3">
                <div className="h-12 w-16 shrink-0 overflow-hidden rounded-lg bg-[linear-gradient(145deg,#0b3d88_0%,#003580_100%)]">
                  {row.cover_image_url ? (
                    <img src={row.cover_image_url} alt="" className="h-full w-full object-cover" />
                  ) : null}
                </div>
                <div className="min-w-0">
                  <p className="font-medium text-ink">{row.label}</p>
                  <p className="text-sm text-ink-muted">
                    {row.kind} · {row.slug}
                    {row.cover_image_url ? ' · cover set' : ' · listing fallback'}
                  </p>
                </div>
              </div>
              <button type="button" className="tv-btn-ghost" onClick={() => setForm(row)}>
                Edit
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
