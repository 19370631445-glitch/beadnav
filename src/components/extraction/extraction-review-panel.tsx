import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ExtractionReviewViewport } from '@/components/extraction/extraction-review-viewport';
import { PrimaryButton } from '@/components/ui/primary-button';
import { colors, spacing } from '@/constants/theme';
import { calculateExtractionReviewProgress } from '@/features/extraction/extraction-review-service';
import { indexToCell } from '@/features/pattern/cell-geometry';
import type { ExtractionCellStatus, GridCalibration, PatternExtractionDraftV1, PatternMapV1 } from '@/types/pattern';

export interface ReviewSaveFeedback {
  state: 'idle' | 'saving' | 'saved' | 'failed';
  index: number | null;
  oldSlot: number | null;
  newSlot: number | null;
  time: string | null;
  correctionDelta: number;
  error: string | null;
}

interface ExtractionReviewPanelProps {
  imageUri: string;
  imageWidth: number;
  imageHeight: number;
  calibration: GridCalibration;
  map: PatternMapV1;
  draft: PatternExtractionDraftV1;
  selectedIndex: number | null;
  feedback: ReviewSaveFeedback;
  onSelect(index: number): void;
  onReview(slot: number | null): Promise<void>;
  onBulkReview(): void;
}

export function ExtractionReviewPanel({
  imageUri,
  imageWidth,
  imageHeight,
  calibration,
  map,
  draft,
  selectedIndex,
  feedback,
  onSelect,
  onReview,
  onBulkReview,
}: ExtractionReviewPanelProps) {
  const [statusFilter, setStatusFilter] = useState<'all' | ExtractionCellStatus>('all');
  const [slotFilter, setSlotFilter] = useState<number | null>(null);
  const selectedCell = selectedIndex === null ? null : draft.cells.find((cell) => cell.index === selectedIndex) ?? null;
  const progress = useMemo(() => calculateExtractionReviewProgress(draft), [draft]);
  const visibleCells = useMemo(() => draft.cells.filter((cell) => {
    if (statusFilter !== 'all' && cell.status !== statusFilter) return false;
    if (slotFilter === null) return true;
    return cell.review === 'slot'
      ? cell.reviewPaletteSlot === slotFilter
      : cell.bestPaletteSlot === slotFilter || cell.secondPaletteSlot === slotFilter;
  }), [draft, slotFilter, statusFilter]);
  const paletteStats = useMemo(() => map.palette.map((entry) => ({
    entry,
    confident: draft.cells.filter((cell) => cell.status === 'confident' && cell.bestPaletteSlot === entry.slot).length,
    uncertain: draft.cells.filter((cell) => cell.status === 'uncertain' && (cell.bestPaletteSlot === entry.slot || cell.secondPaletteSlot === entry.slot)).length,
  })), [draft, map.palette]);
  const selectedCoordinate = selectedCell ? indexToCell(selectedCell.index, draft.columns) : null;
  const weights = selectedCell ? relativeCandidateWeights(selectedCell.bestDistance, selectedCell.secondDistance) : null;
  const lastCorrection = draft.corrections?.length ? draft.corrections[draft.corrections.length - 1] : null;
  const isSaving = feedback.state === 'saving';

  return (
    <View style={styles.card}>
      <Text style={styles.title}>3. 预览与人工审查</Text>
      <Text style={styles.hint}>总格子 {draft.cells.length} · 确定 {draft.statistics.confident} · 不确定 {draft.statistics.uncertain} · 未识别 {draft.statistics.unassigned}</Text>

      <View style={styles.progressPanel}>
        <Text style={styles.panelTitle}>人工审查进度</Text>
        <Text style={styles.hint}>总不确定 {progress.totalUncertain} · 已处理 {progress.processed} · 剩余 {progress.pending}</Text>
        <Text style={styles.hint}>已确认 {progress.confirmed} · 已跳过 {progress.skipped} · 未处理 {progress.pending}</Text>
        <Text style={styles.hint}>纠错记录总数 {draft.corrections?.length ?? 0}</Text>
      </View>

      <View style={styles.paletteStats}>
        {paletteStats.map(({ entry, confident, uncertain }) => (
          <Pressable key={entry.slot} onPress={() => { setSlotFilter(entry.slot); setStatusFilter('all'); }}>
            <Text style={styles.hint}>{entry.code}：预计 {entry.expectedCount ?? '—'} · 高置信 {confident} · 不确定候选 {uncertain}</Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.toolbar}>
        {(['all', 'confident', 'uncertain', 'unassigned'] as const).map((status) => (
          <PrimaryButton
            key={status}
            label={`${statusLabel(status)}${statusFilter === status ? ' ✓' : ''}`}
            variant="secondary"
            onPress={() => setStatusFilter(status)}
          />
        ))}
      </View>
      <View style={styles.toolbar}>
        <PrimaryButton label={slotFilter === null ? '所有色号' : '清除色号筛选'} variant="secondary" onPress={() => setSlotFilter(null)} />
        {map.palette.map((entry) => <PrimaryButton key={entry.slot} label={entry.code} variant={slotFilter === entry.slot ? 'primary' : 'secondary'} onPress={() => setSlotFilter(entry.slot)} />)}
      </View>

      <View style={styles.stickySelection}>
        <Text style={styles.panelTitle}>当前审查</Text>
        {selectedCell && selectedCoordinate ? (
          <>
            <Text style={styles.currentIndex}>第 {selectedCell.index + 1} 格 · row {selectedCoordinate.row + 1} · column {selectedCoordinate.column + 1} · index {selectedCell.index}</Text>
            <Text style={styles.hint}>预测：{codeForSlot(map, selectedCell.bestPaletteSlot)} · ΔE {selectedCell.bestDistance?.toFixed(2) ?? '—'}</Text>
            <Text style={styles.hint}>第二候选：{codeForSlot(map, selectedCell.secondPaletteSlot)} · ΔE {selectedCell.secondDistance?.toFixed(2) ?? '—'}</Text>
            {weights ? <Text style={styles.hint}>候选：{codeForSlot(map, selectedCell.bestPaletteSlot)} {weights.best}% · {codeForSlot(map, selectedCell.secondPaletteSlot)} {weights.second}%</Text> : null}
            <Text style={styles.hint}>当前人工状态：{reviewLabel(selectedCell.review, codeForSlot(map, selectedCell.reviewPaletteSlot))}</Text>
            <View style={styles.toolbar}>
              {[selectedCell.bestPaletteSlot, selectedCell.secondPaletteSlot]
                .filter((slot): slot is number => slot !== null)
                .map((slot) => <PrimaryButton key={slot} label={isSaving ? '处理中…' : `确认 ${codeForSlot(map, slot)}`} disabled={isSaving} onPress={() => void onReview(slot)} />)}
              <PrimaryButton label={isSaving ? '处理中…' : '跳过'} variant="secondary" disabled={isSaving} onPress={() => void onReview(null)} />
              {selectedCell.status === 'uncertain' ? <PrimaryButton label="批量确认相近格" variant="secondary" disabled={isSaving} onPress={onBulkReview} /> : null}
            </View>
            <Text style={styles.hint}>修改其他色号：</Text>
            <View style={styles.toolbar}>
              {map.palette
                .filter((entry) => entry.slot !== selectedCell.bestPaletteSlot && entry.slot !== selectedCell.secondPaletteSlot)
                .map((entry) => <PrimaryButton key={entry.slot} label={`改为 ${entry.code}`} variant="secondary" disabled={isSaving} onPress={() => void onReview(entry.slot)} />)}
            </View>
          </>
        ) : <Text style={styles.hint}>请在下方图纸中点击黄色或红色格子。</Text>}

        {feedback.state === 'saving' ? <Text style={styles.processing}>处理中…正在保存并重新读取校验。</Text> : null}
        {feedback.state === 'saved' ? <Text style={styles.success}>✅ 已确认该格 · 当前 {codeForSlot(map, feedback.newSlot)} · slot {feedback.newSlot ?? '—'} · 纠错记录 +{feedback.correctionDelta}</Text> : null}
        {feedback.state === 'failed' ? <Text style={styles.error}>❌ 保存失败：{feedback.error}</Text> : null}
      </View>

      <ExtractionReviewViewport
        imageUri={imageUri}
        imageWidth={imageWidth}
        imageHeight={imageHeight}
        calibration={calibration}
        rows={draft.rows}
        columns={draft.columns}
        cells={visibleCells}
        selectedIndex={selectedIndex}
        onSelect={onSelect}
      />

      <View style={styles.diagnostic}>
        <Text style={styles.panelTitle}>最近一次修正</Text>
        <Text selectable style={styles.hint}>index: {feedback.index ?? lastCorrection?.index ?? '—'}</Text>
        <Text selectable style={styles.hint}>old slot: {feedback.oldSlot ?? lastCorrection?.originalPredictedSlot ?? '—'}</Text>
        <Text selectable style={styles.hint}>new slot: {feedback.newSlot ?? lastCorrection?.userConfirmedSlot ?? '—'}</Text>
        <Text selectable style={styles.hint}>time: {feedback.time ?? lastCorrection?.createdAt ?? '—'}</Text>
        <Text selectable style={feedback.state === 'failed' ? styles.error : styles.hint}>save status: {feedback.state}</Text>
      </View>
    </View>
  );
}

function statusLabel(status: 'all' | ExtractionCellStatus) {
  return status === 'all' ? '全部' : status === 'confident' ? '高置信' : status === 'uncertain' ? '不确定' : '未识别';
}
function codeForSlot(map: PatternMapV1, slot: number | null) { return slot === null ? '未识别' : map.palette.find((entry) => entry.slot === slot)?.code ?? `slot ${slot}`; }
function reviewLabel(review: 'none' | 'slot' | 'unassigned', code: string) { return review === 'none' ? '未处理' : review === 'unassigned' ? '已跳过' : `已确认 ${code}`; }
function relativeCandidateWeights(best: number | null, second: number | null) { if (best === null || second === null || best < 0 || second < 0) return null; const total = best + second; if (total === 0) return { best: 50, second: 50 }; const bestWeight = Math.round(second / total * 100); return { best: bestWeight, second: 100 - bestWeight }; }

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 16, padding: spacing.md, gap: spacing.sm },
  title: { color: colors.text, fontSize: 16, fontWeight: '800' },
  panelTitle: { color: colors.text, fontWeight: '800' },
  currentIndex: { color: colors.text, fontSize: 16, fontWeight: '800' },
  hint: { color: colors.mutedText, lineHeight: 20 },
  toolbar: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  paletteStats: { gap: 3 },
  progressPanel: { padding: spacing.sm, borderRadius: 12, backgroundColor: '#EEF4FF', borderWidth: 1, borderColor: '#B8D0FF', gap: 3 },
  stickySelection: { position: 'sticky' as never, top: 0, zIndex: 20, padding: spacing.sm, borderRadius: 12, backgroundColor: '#FFFFFF', borderWidth: 2, borderColor: '#8AA9DF', gap: 6 },
  processing: { color: '#855C00', backgroundColor: '#FFF3D0', padding: 8, borderRadius: 8 },
  success: { color: '#0C6B2B', backgroundColor: '#E4F7E9', padding: 8, borderRadius: 8, fontWeight: '700' },
  error: { color: '#B73636', backgroundColor: '#FDEAEA', padding: 8, borderRadius: 8 },
  diagnostic: { padding: spacing.sm, borderRadius: 12, backgroundColor: '#F5F7FB', gap: 3 },
});
