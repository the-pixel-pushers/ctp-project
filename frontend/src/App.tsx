import { useEffect, useRef, useState, useTransition } from 'react'
import { AlertCircle, X } from 'lucide-react'
import { UploadView } from './components/UploadView'
import { GalleryView } from './components/GalleryView'
import { TuningPanel } from './components/TuningPanel'
import { ProgressBar } from './components/ProgressBar'
import { PresetSuggestionBanner, type SuggestionState } from './components/PresetSuggestionBanner'
import {
  analysisFields,
  cullPhotos,
  keepClassification,
  REANALYZE_SKIP,
  suggestPreset,
  warmUp,
  type AnalysisFields,
} from './lib/api'
import type { Photo } from './lib/photos'
import { overridesOf, useTuning, valuesEqual, valuesForPreset, type TuningValues } from './lib/tuning'
import { uploadWidth } from './lib/upload'

type Tab = 'upload' | 'gallery'

/** What Undo needs after accepting a suggestion, plus the values the preset applied. */
interface UndoSnapshot {
  values: TuningValues
  fields: Map<string, AnalysisFields>
  appliedValues: TuningValues
}

const sameFlags = (a: Record<string, string>, b: Record<string, string>) =>
  Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([k, v]) => b[k] === v)

function App() {
  const [activeTab, setActiveTab] = useState<Tab>('upload')
  // The switch's pill follows `navTab` right away; the page itself (`activeTab`) renders in a
  // transition, so drawing a large gallery can't stall the slide.
  const [navTab, setNavTab] = useState<Tab>('upload')
  const [, startTransition] = useTransition()
  const goTo = (tab: Tab) => {
    setNavTab(tab)
    startTransition(() => setActiveTab(tab))
  }
  const [photos, setPhotos] = useState<Photo[]>([])
  const tuning = useTuning()
  useEffect(warmUp, [])
  const [isReanalyzing, setIsReanalyzing] = useState(false)
  const [reanalyzeProgress, setReanalyzeProgress] = useState({ done: 0, total: 0 })
  const [reanalyzeError, setReanalyzeError] = useState<string | null>(null)
  const [suggestion, setSuggestion] = useState<SuggestionState | null>(null)
  const [undoSnapshot, setUndoSnapshot] = useState<UndoSnapshot | null>(null)
  // Bumped on every import so a late suggestion response for an older batch is ignored.
  const suggestionRequest = useRef(0)

  const handleAnalyzed = (newPhotos: Photo[], overridesUsed: TuningValues) => {
    setPhotos((prev) => [...newPhotos, ...prev])
    goTo('gallery')
    const request = ++suggestionRequest.current
    setSuggestion(null)
    setUndoSnapshot(null)
    // The suggestion rules are calibrated on default-tuning metrics; a batch analyzed with a
    // deliberate preset or slider change is left alone.
    if (Object.keys(overridesUsed).length > 0) return
    suggestPreset(newPhotos)
      .then((s) => {
        if (s && request === suggestionRequest.current) setSuggestion({ kind: 'offer', suggestion: s })
      })
      .catch(() => {
        /* a suggestion is optional: no banner */
      })
  }

  /**
   * Re-run every photo in the gallery through the backend with the given (or current) overrides.
   * Resolves to how many photos' flags changed, or null if nothing was re-analyzed.
   */
  const reanalyze = async (
    overrides: TuningValues = tuning.overrides
  ): Promise<{ changed: number; total: number } | null> => {
    if (isReanalyzing || photos.length === 0) return null
    setIsReanalyzing(true)
    setReanalyzeError(null)
    const targets = photos
    try {
      const results = await cullPhotos(
        targets.map((p) => p.file),
        overrides,
        (done, total) => setReanalyzeProgress({ done, total }),
        uploadWidth(tuning.catalog, overrides),
        REANALYZE_SKIP
      )
      const updates = new Map<string, AnalysisFields>()
      let failed = 0
      let changed = 0
      results.forEach((result, i) => {
        if (result.status !== 'success') {
          failed++
          return
        }
        const fields = keepClassification(targets[i], analysisFields(result.analyses), result.analyses)
        if (!sameFlags(targets[i].flags, fields.flags)) changed++
        updates.set(targets[i].id, fields)
      })
      // Merge by id: photos may have been picked or removed while the request was in flight.
      setPhotos((prev) => prev.map((p) => (updates.has(p.id) ? { ...p, ...updates.get(p.id)! } : p)))
      if (failed > 0) setReanalyzeError(`${failed} photo${failed !== 1 ? 's' : ''} could not be re-analyzed`)
      return { changed, total: updates.size }
    } catch (e) {
      setReanalyzeError(e instanceof Error ? e.message : 'Re-analysis failed')
      return null
    } finally {
      setIsReanalyzing(false)
    }
  }

  const presetLabel = (id: string) => tuning.catalog?.presets.find((p) => p.id === id)?.label ?? id

  const acceptPreset = async (presetId: string) => {
    const catalog = tuning.catalog
    const preset = catalog?.presets.find((p) => p.id === presetId)
    if (!catalog || !preset || isReanalyzing) return
    const request = suggestionRequest.current
    const snapshot: UndoSnapshot = {
      values: tuning.values,
      fields: new Map(
        photos.map((p) => [
          p.id,
          {
            issues: p.issues,
            flags: p.flags,
            scores: p.scores,
            metrics: p.metrics,
            category: p.category,
            categoryConfidence: p.categoryConfidence,
          },
        ])
      ),
      appliedValues: valuesForPreset(catalog, preset),
    }
    tuning.applyPreset(preset)
    const outcome = await reanalyze(overridesOf(catalog, snapshot.appliedValues))
    if (!outcome) {
      tuning.restoreValues(snapshot.values) // labels weren't updated, so don't leave settings changed
      return
    }
    if (request !== suggestionRequest.current) return // a new import replaced this suggestion
    setUndoSnapshot(snapshot)
    setSuggestion({ kind: 'applied', presetId, ...outcome })
  }

  const undoPreset = () => {
    if (!undoSnapshot) return
    const { values, fields } = undoSnapshot
    tuning.restoreValues(values)
    setPhotos((prev) => prev.map((p) => (fields.has(p.id) ? { ...p, ...fields.get(p.id)! } : p)))
    setUndoSnapshot(null)
    setSuggestion(null)
  }

  const dismissSuggestion = () => {
    setSuggestion(null)
    setUndoSnapshot(null)
  }

  // Undo only makes sense while the accepted preset is still what's applied.
  const canUndo = undoSnapshot !== null && valuesEqual(undoSnapshot.appliedValues, tuning.values)

  return (
    <div className="min-h-screen bg-canvas flex flex-col relative">

      {/* Masthead: wordmark left, sections right, one rule underneath. */}
      <header className="sticky top-0 z-40 border-b border-line bg-canvas">
        <div className="mx-auto flex h-16 max-w-[1400px] items-center justify-between px-6">
          <span className="font-display text-2xl font-bold tracking-[-0.02em] text-white">
            PhotoCull<span className="text-accent-ink">.</span>
          </span>

          <nav role="tablist" aria-label="View" className="flex h-full items-stretch gap-8">
            {([
              { tab: 'upload', label: 'Import' },
              { tab: 'gallery', label: 'Gallery', count: photos.length },
            ] as const).map(({ tab, label, ...rest }) => {
              const active = navTab === tab
              const count = 'count' in rest ? rest.count : 0
              return (
                <button
                  key={tab}
                  role="tab"
                  aria-selected={active}
                  onClick={() => goTo(tab)}
                  className={`relative flex items-baseline gap-2 text-[15px] font-medium transition-colors duration-150 cursor-pointer self-center ${
                    active ? 'text-white' : 'text-neutral-500 hover:text-white'
                  }`}
                >
                  {label}
                  {count > 0 && <span className="font-mono text-[11px] text-neutral-500">{count}</span>}
                  <span
                    aria-hidden
                    className={`absolute -bottom-[21px] left-0 right-0 h-[2px] bg-accent transition-transform duration-200 origin-left ${
                      active ? 'scale-x-100' : 'scale-x-0'
                    }`}
                  />
                </button>
              )
            })}
          </nav>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 relative z-10 pt-10 pb-16">
        <div className="max-w-[1400px] mx-auto px-6">
          {activeTab === 'upload' ? (
            <UploadView onAnalyzed={handleAnalyzed} tuning={tuning} />
          ) : (
            <GalleryView
              photos={photos}
              setPhotos={setPhotos}
              onGoToUpload={() => goTo('upload')}
              // Upload has its own preset picker; full tuning sits with the gallery's filters.
              tuning={
                <>
                  <TuningPanel
                    tuning={tuning}
                    photoCount={photos.length}
                    isReanalyzing={isReanalyzing}
                    onReanalyze={() => reanalyze()}
                    suggestedPresetId={suggestion?.kind === 'offer' ? suggestion.suggestion.preset_id : null}
                  />

                  {isReanalyzing && (
                    <ProgressBar label="Re-analyzing photos…" done={reanalyzeProgress.done} total={reanalyzeProgress.total} />
                  )}

                  {suggestion && (
                    <PresetSuggestionBanner
                      state={suggestion}
                      labelFor={presetLabel}
                      isReanalyzing={isReanalyzing}
                      canUndo={canUndo}
                      onAccept={acceptPreset}
                      onUndo={undoPreset}
                      onDismiss={dismissSuggestion}
                    />
                  )}

                  {reanalyzeError && (
                    <div className="flex items-center gap-3 px-4 py-3 border border-red-400/20 bg-red-500/[0.06] text-red-300 text-[13px]">
                      <AlertCircle className="w-4 h-4 flex-shrink-0" strokeWidth={1.5} />
                      <span className="flex-1">{reanalyzeError}</span>
                      <button
                        onClick={() => setReanalyzeError(null)}
                        aria-label="Dismiss error"
                        className="p-1 hover:bg-red-500/10 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                      </button>
                    </div>
                  )}
                </>
              }
            />
          )}
        </div>
      </main>

      {/* Footer */}
      <footer className="relative z-10 border-t border-line py-6">
        <div className="max-w-[1400px] mx-auto px-6 flex items-center justify-between">
          <p className="text-[12px] text-neutral-600">PhotoCull</p>
          <p className="text-[12px] text-neutral-600">The software suggests. You decide.</p>
        </div>
      </footer>
    </div>
  )
}

export default App
