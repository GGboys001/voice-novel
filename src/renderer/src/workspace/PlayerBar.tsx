import { useEffect, useRef, useState } from 'react'
import {
  FolderOpen,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Square,
  X
} from 'lucide-react'
import type { Job, Role, Segment } from '../../../shared/types'
import { PENDING_COLOR, roleColor } from './colors'

export interface Track {
  url: string
  title: string
  segmentId?: string
  role?: Role
}

interface PlayerBarProps {
  track: Track | null
  selectedSegment: Segment | null
  selectedRole: Role | undefined
  job: Job | null
  onPrev: () => void
  onNext: () => void
  onPlaySelected: () => void
  onEnded: () => void
  onJobControl: (action: 'pause' | 'resume' | 'cancel' | 'dismiss') => Promise<void>
  onReveal: () => Promise<void>
}

function fmt(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00'
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

const JOB_LABELS: Record<Job['kind'], string> = {
  annotate: '切分与标注',
  analyze: 'LLM 角色标注',
  direct: '语音标签标注',
  synthesize: '批量配音合成',
  export: '导出有声书'
}

export function PlayerBar({
  track,
  selectedSegment,
  selectedRole,
  job,
  onPrev,
  onNext,
  onPlaySelected,
  onEnded,
  onJobControl,
  onReveal
}: PlayerBarProps) {
  const audioRef = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)

  useEffect(() => {
    const el = audioRef.current
    if (!el) return
    if (!track) {
      el.pause()
      setPlaying(false)
      setCurrentTime(0)
      setDuration(0)
      return
    }
    el.src = track.url
    el.currentTime = 0
    void el.play().then(
      () => setPlaying(true),
      () => setPlaying(false)
    )
  }, [track])

  function togglePlay() {
    const el = audioRef.current
    if (!el) return
    if (!track) {
      onPlaySelected()
      return
    }
    if (el.paused) {
      void el.play().then(
        () => setPlaying(true),
        () => setPlaying(false)
      )
    } else {
      el.pause()
      setPlaying(false)
    }
  }

  const displayRole = track?.role ?? selectedRole
  const palette = displayRole ? roleColor(displayRole.color) : PENDING_COLOR
  const jobPct = job && job.total > 0 ? Math.min(100, Math.round((job.done / job.total) * 100)) : 0
  const isRunning = job?.state === 'running'
  const isPaused = job?.state === 'paused'
  const isBusy = isRunning || isPaused

  return (
    <footer className="vn-bottom">
      <audio
        ref={audioRef}
        onTimeUpdate={e => setCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={e => setDuration(e.currentTarget.duration || 0)}
        onPause={() => setPlaying(false)}
        onPlay={() => setPlaying(true)}
        onEnded={() => {
          setPlaying(false)
          onEnded()
        }}
      />

      {job && (
        <div
          className={`vn-job-bar${job.failed > 0 || job.state === 'interrupted' ? ' is-error' : ''}`}
          role="status"
          aria-live="polite"
        >
          <strong>{JOB_LABELS[job.kind]}</strong>
          <div className="vn-job-progress" aria-hidden="true">
            <div className="vn-job-progress-fill" style={{ width: `${jobPct}%` }} />
          </div>
          <span>
            {job.done}/{job.total}
            {job.failed > 0 ? `（异常 ${job.failed}）` : ''}
          </span>
          <span style={{ flex: 1, color: 'var(--text-muted)' }}>
            {isPaused ? '已暂停' : job.message || (isRunning ? '处理中…' : '')}
          </span>
          {isRunning && (
            <button
              type="button"
              className="vn-btn vn-btn-sm"
              onClick={() => void onJobControl('pause')}
            >
              <Pause size={13} />
              暂停
            </button>
          )}
          {isPaused && (
            <button
              type="button"
              className="vn-btn vn-btn-primary vn-btn-sm"
              onClick={() => void onJobControl('resume')}
            >
              <Play size={13} />
              继续
            </button>
          )}
          {isBusy && (
            <button
              type="button"
              className="vn-btn vn-btn-danger vn-btn-sm"
              onClick={() => void onJobControl('cancel')}
            >
              <Square size={13} />
              停止
            </button>
          )}
          {!isBusy && job.kind === 'export' && job.state === 'finished' && (
            <button type="button" className="vn-btn vn-btn-soft vn-btn-sm" onClick={() => void onReveal()}>
              <FolderOpen size={13} />
              打开位置
            </button>
          )}
          {!isBusy && (
            <button
              type="button"
              className="vn-btn vn-btn-sm"
              aria-label="关闭任务提示"
              onClick={() => void onJobControl('dismiss')}
            >
              <X size={13} />
            </button>
          )}
        </div>
      )}

      <div className="vn-player" aria-label="音频播放器">
        <div className="vn-player-controls">
          <button
            type="button"
            className="vn-icon-btn"
            aria-label="上一句"
            onClick={onPrev}
            disabled={!selectedSegment}
          >
            <SkipBack size={18} />
          </button>
          <button
            type="button"
            className="vn-icon-btn vn-btn-primary"
            aria-label={playing ? '暂停播放' : '播放当前句'}
            onClick={togglePlay}
            disabled={!track && !selectedSegment?.audio}
          >
            {playing ? <Pause size={18} /> : <Play size={18} />}
          </button>
          <button
            type="button"
            className="vn-icon-btn"
            aria-label="下一句"
            onClick={onNext}
            disabled={!selectedSegment}
          >
            <SkipForward size={18} />
          </button>
        </div>

        <div className="vn-player-info">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span
              className="vn-role-tag"
              style={{
                background: palette.bg,
                color: palette.fg,
                borderColor: palette.border
              }}
            >
              <span className="vn-role-dot" style={{ background: palette.accent }} />
              {displayRole?.name ?? (track ? '试听' : '未选角色')}
            </span>
          </div>
          <span className="vn-player-text" title={track?.title ?? selectedSegment?.text ?? ''}>
            {track?.title ?? selectedSegment?.text ?? '选择一句已配音的台词开始播放'}
          </span>
        </div>

        <div className="vn-player-seek">
          <span className="vn-player-time">{fmt(currentTime)}</span>
          <input
            type="range"
            aria-label="播放进度"
            min={0}
            max={duration || 0}
            step={0.05}
            value={Math.min(currentTime, duration || 0)}
            disabled={!track}
            onChange={e => {
              const next = Number(e.target.value)
              setCurrentTime(next)
              if (audioRef.current) audioRef.current.currentTime = next
            }}
          />
          <span className="vn-player-time">{fmt(duration)}</span>
        </div>
      </div>
    </footer>
  )
}
