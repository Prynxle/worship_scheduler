'use client';

import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { getSupabaseClient } from '@/lib/supabase/client';
import { ArrowDown, ArrowUp, ExternalLink, Plus, Trash2 } from 'lucide-react';

export type SongItem = { id?: string; title: string; song_url: string; musical_key?: string | null; chords_url?: string | null; position?: number };
export type ServiceLineup = {
  id: string; status: 'submitted' | 'confirmed' | 'withdrawn'; submitted_at: string; updated_at: string;
  songs: SongItem[];
};
export type ServiceTeamMember = { name: string; role: string; instrument: string | null; is_leader: boolean; is_devotion?: boolean };
export type SongService = {
  service_id: string; date: string; week_number: number; leader_name: string;
  instrumentalists: { name: string; instrument: string }[]; backups: string[];
  schedule_status?: string; schedule_version?: number;
  team?: ServiceTeamMember[];
  devotion_name?: string;
  is_leader?: boolean; lineup: ServiceLineup | null;
};

type Props = { service: SongService; onRefresh: () => void };
const blankSong = (): SongItem => ({ title: '', song_url: '', musical_key: '', chords_url: '' });

async function authHeaders() {
  const session = (await getSupabaseClient().auth.getSession()).data.session;
  if (!session) throw new Error('Your session has expired. Please sign in again.');
  return { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' };
}

export function SongLineupPanel({ service, onRefresh }: Props) {
  const [songs, setSongs] = useState<SongItem[]>(() => service.lineup?.songs.length ? service.lineup.songs.map((song) => ({ ...song })) : [blankSong(), blankSong()]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const leaderCanEdit = service.is_leader === true;
  const hasLineup = !!service.lineup;
  const team = service.team ?? [
    ...(service.leader_name && service.leader_name !== 'Unassigned' ? [{ name: service.leader_name, role: 'Worship Leader', instrument: null, is_leader: true, is_devotion: false }] : []),
    ...service.instrumentalists.map((item) => ({ name: item.name, role: 'Instrumentalist', instrument: item.instrument, is_leader: false, is_devotion: false })),
    ...service.backups.map((name) => ({ name, role: 'Backup Singer', instrument: null, is_leader: false, is_devotion: false })),
    ...(service.devotion_name && service.devotion_name !== 'Unassigned' ? [{ name: service.devotion_name, role: 'Devotion', instrument: null, is_leader: false, is_devotion: true }] : []),
  ];

  function updateSong(index: number, key: keyof SongItem, value: string) {
    setSongs((items) => items.map((song, itemIndex) => itemIndex === index ? { ...song, [key]: value } : song));
  }

  async function submit() {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const headers = await authHeaders();
      const response = await fetch('/api/song-lineups', { method: 'POST', headers, body: JSON.stringify({ service_id: service.service_id, songs }) });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error ?? 'Could not save the lineup.');
      setNotice('Songs saved and shared with members assigned to this service.');
      onRefresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save the lineup.'); }
    finally { setBusy(false); }
  }

  const dateLabel = new Date(`${service.date}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const visibleSongs = leaderCanEdit ? songs : service.lineup?.songs ?? [];
  return (
    <Card className="overflow-hidden border-border/80 shadow-none">
      <CardHeader className="gap-4 border-b border-border/70 bg-[linear-gradient(180deg,color-mix(in_oklab,var(--primary)_7%,transparent),transparent)] px-4 py-4 sm:px-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-primary">Week {service.week_number} worship songs</p>
            <h3 className="mt-1.5 font-heading text-lg font-semibold tracking-tight text-foreground">{dateLabel}</h3>
          </div>
          <Badge variant={!hasLineup ? 'outline' : 'secondary'} className="shrink-0">{hasLineup ? 'Songs submitted' : 'Not submitted'}</Badge>
        </div>
        <div className="rounded-2xl border border-border/70 bg-background/70 p-3.5 backdrop-blur-[1px]">
          <div className="flex items-center justify-between gap-3">
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Serving with you</p>
            <p className="text-[11px] text-muted-foreground">{team.length} {team.length === 1 ? 'person' : 'people'}</p>
          </div>
          {team.length ? (
            <ul className="mt-3 grid gap-2 sm:grid-cols-2" aria-label="Assigned team members">
              {team.map((person, index) => (
                <li key={`${person.role}-${person.name}-${index}`} className={`flex min-w-0 items-start gap-3 rounded-xl border px-3 py-2.5 ${person.is_leader ? 'border-primary/25 bg-primary/[0.05]' : 'border-border/70 bg-muted/[0.18]'}`}>
                  <span aria-hidden="true" className={`mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${person.is_leader ? 'bg-primary text-primary-foreground' : 'bg-muted text-foreground/75'}`}>
                    {person.name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('') || '?'}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-foreground">{person.name}</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {person.role}{person.instrument ? <span className="text-foreground/60"> · {person.instrument}</span> : null}
                      {person.is_devotion ? <span className="text-foreground/60"> · Devotion</span> : null}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          ) : <p className="mt-3 text-sm text-muted-foreground">No team members assigned yet.</p>}
        </div>
      </CardHeader>
      <CardContent className="space-y-4 p-4 sm:p-5">
        {!hasLineup && !leaderCanEdit ? <p className="rounded-xl border border-dashed border-border/80 bg-muted/[0.12] px-4 py-4 text-sm text-muted-foreground">The worship leader has not added songs for this week yet.</p> : null}
        {visibleSongs.map((song, index) => (
          <div key={song.id ?? `song-${index}`} className="grid gap-3 rounded-xl border border-border/80 p-3.5 sm:grid-cols-2">
            <div className="space-y-2">
              {leaderCanEdit ? <>
                <Label htmlFor={`song-title-${service.service_id}-${index}`}>Song {index + 1} title</Label>
                <Input id={`song-title-${service.service_id}-${index}`} value={song.title} onChange={(event) => updateSong(index, 'title', event.target.value)} placeholder="Song title" />
                <Label htmlFor={`song-url-${service.service_id}-${index}`}>Song URL</Label>
                <Input id={`song-url-${service.service_id}-${index}`} type="url" value={song.song_url} onChange={(event) => updateSong(index, 'song_url', event.target.value)} placeholder="https://..." />
              </> : <>
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Song {index + 1}</p>
                <p className="font-medium text-foreground">{song.title}</p>
                <a className="inline-flex min-h-11 items-center gap-1.5 break-all text-sm text-primary underline underline-offset-4" href={song.song_url} target="_blank" rel="noreferrer">Open song link <ExternalLink className="h-3.5 w-3.5 shrink-0" /></a>
              </>}
            </div>
            <div className="space-y-2">
              {leaderCanEdit ? <>
                <Label htmlFor={`song-key-${service.service_id}-${index}`}>Musical key</Label>
                <Input id={`song-key-${service.service_id}-${index}`} value={song.musical_key ?? ''} onChange={(event) => updateSong(index, 'musical_key', event.target.value)} placeholder="e.g. Bb, G, F#m" />
                <Label htmlFor={`song-chords-${service.service_id}-${index}`}>Chords URL <span className="font-normal text-muted-foreground">(optional)</span></Label>
                <Input id={`song-chords-${service.service_id}-${index}`} type="url" value={song.chords_url ?? ''} onChange={(event) => updateSong(index, 'chords_url', event.target.value)} placeholder="https://..." />
              </> : <>
                {song.musical_key ? <p className="inline-flex rounded-md bg-muted px-2 py-1 text-xs font-medium text-foreground">Key: {song.musical_key}</p> : <p className="text-sm text-muted-foreground">Key not set</p>}
                {song.chords_url ? <a className="inline-flex min-h-11 items-center gap-1.5 text-sm text-primary underline underline-offset-4" href={song.chords_url} target="_blank" rel="noreferrer">Chord chart <ExternalLink className="h-3.5 w-3.5" /></a> : <p className="text-sm text-muted-foreground">No chord chart</p>}
              </>}
            </div>
            {leaderCanEdit ? <div className="flex gap-1 sm:col-span-2 sm:justify-end"><Button type="button" size="icon-sm" className="size-11" variant="ghost" disabled={index === 0} aria-label={`Move song ${index + 1} up`} onClick={() => setSongs((items) => { const next = [...items]; [next[index - 1], next[index]] = [next[index], next[index - 1]]; return next; })}><ArrowUp /></Button><Button type="button" size="icon-sm" className="size-11" variant="ghost" disabled={index === songs.length - 1} aria-label={`Move song ${index + 1} down`} onClick={() => setSongs((items) => { const next = [...items]; [next[index], next[index + 1]] = [next[index + 1], next[index]]; return next; })}><ArrowDown /></Button><Button type="button" size="icon-sm" className="size-11" variant="ghost" disabled={songs.length <= 2} aria-label={`Remove song ${index + 1}`} onClick={() => setSongs((items) => items.filter((_, itemIndex) => itemIndex !== index))}><Trash2 /></Button></div> : null}
          </div>
        ))}
        {leaderCanEdit ? <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" onClick={() => setSongs((items) => [...items, blankSong()])} disabled={busy || songs.length >= 30}><Plus className="mr-1 h-4 w-4" />Add song</Button><Button type="button" onClick={() => void submit()} disabled={busy} aria-busy={busy}>{busy ? 'Saving...' : hasLineup ? 'Save changes' : 'Save songs'}</Button></div> : null}
        {notice ? <p role="status" className="text-sm text-primary">{notice}</p> : null}
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      </CardContent>
    </Card>
  );
}
