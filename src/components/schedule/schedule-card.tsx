'use client';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Eye, MoreVertical, AlertTriangle } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { TiltCard } from '@/components/ui/tilt-card';

interface ScheduleCardProps {
  id: string;
  date: string;
  week_number: number;
  leader_name: string;
  leader_avatar?: string;
  backup_singers: { name: string; avatar?: string }[];
  instrumentalists: { instrument: string; name: string }[];
  devotion_name?: string;
  status: 'draft' | 'validated' | 'published' | 'archived';
  conflict_count: number;
  index?: number;
  onView?: () => void;
  legacy_unscoped?: boolean;
}

export function ScheduleCard({
  date,
  week_number,
  leader_name,
  leader_avatar,
  backup_singers,
  instrumentalists,
  devotion_name,
  status,
  conflict_count,
  index = 0,
  onView,
  legacy_unscoped = false,
}: ScheduleCardProps) {
  const getStatusColor = (status: string) => {
    switch (status) {
      case 'published':
        return 'bg-primary/15 text-primary border-primary/20';
      case 'validated':
        return 'bg-accent/15 text-accent border-accent/20';
      case 'archived':
        return 'bg-muted text-muted-foreground border-border';
      default:
        return 'bg-muted text-muted-foreground border-border';
    }
  };

  // interactive={false}: the header owns the week's actions menu. The hover tilt
  // moves the surface out from under the pointer mid-press, so a press starting
  // on the [...] trigger and ending on the card fires `click` on the card instead
  // of the trigger and the menu never opened. Same fix as member-card.tsx.
  return (
    <TiltCard tilt={5} glare={true} interactive={false} delay={Math.min(index, 8) * 0.06}>
      <Card className="card-glow mobile-list-card-tall w-full cursor-default">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-3">
              <div className="icon-chip bg-primary/10">
                <span className="text-xl font-bold text-primary">{week_number}</span>
              </div>
              <div className="min-w-0">
                <CardTitle className="text-base text-foreground">Week {week_number}</CardTitle>
                <p className="truncate text-sm text-muted-foreground">
                  {new Date(date).toLocaleDateString('en-US', {
                    weekday: 'long',
                    month: 'long',
                    day: 'numeric',
                  })}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Badge className={`max-w-24 truncate ${getStatusColor(status)}`}>{legacy_unscoped ? 'legacy' : status}</Badge>
              <DropdownMenu>
                <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label={`Actions for week ${week_number}`} />}>
                  <MoreVertical className="h-4 w-4" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={onView} disabled={!onView}>
                    <Eye className="mr-2 h-4 w-4" />
                    View
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            {/* Leader with gradient ring avatar */}
            <div className="flex items-center gap-3">
              <div className="relative rounded-full bg-gradient-to-br from-primary via-accent to-[oklch(0.55_0.040_50)] p-[2px]">
                <div className="rounded-full bg-card">
                  <Avatar className="h-10 w-10 rounded-full">
                    <AvatarImage src={leader_avatar} />
                    <AvatarFallback className="bg-primary/10 text-primary text-sm font-semibold rounded-full">
                      {leader_name.split(' ').map(n => n[0]).join('')}
                    </AvatarFallback>
                  </Avatar>
                </div>
              </div>
              <div className="min-w-0">
                <div className="text-xs text-muted-foreground">Worship Leader</div>
                <div className="truncate font-medium text-foreground">{leader_name}</div>
              </div>
            </div>

            <div>
              <div className="text-xs text-muted-foreground mb-2">Backup Singers</div>
              <div className="flex flex-wrap gap-1.5">
                {backup_singers.map((singer, index) => (
                  <Badge key={index} variant="secondary" className="font-normal">
                    {singer.name}
                  </Badge>
                ))}
              </div>
            </div>

            <div>
              <div className="text-xs text-muted-foreground mb-2">Instrumentalists</div>
              <div className="flex flex-wrap gap-1.5">
                {instrumentalists.map((inst, index) => (
                  <Badge key={index} variant="outline" className="font-normal">
                    {inst.instrument}: {inst.name}
                  </Badge>
                ))}
              </div>
            </div>

            {devotion_name && (
              <div>
                <div className="text-xs text-muted-foreground">Devotion</div>
                <div className="font-medium text-foreground">{devotion_name}</div>
              </div>
            )}

            {conflict_count > 0 && (
              <div className="flex items-center gap-2 text-[oklch(0.70_0.08_80)]">
                <AlertTriangle className="h-4 w-4" />
                <span className="text-sm">{conflict_count} conflict(s) found</span>
              </div>
            )}
            {legacy_unscoped ? <p className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">Historical schedule · ministry ownership is unknown</p> : null}
          </div>
        </CardContent>
      </Card>
    </TiltCard>
  );
}
