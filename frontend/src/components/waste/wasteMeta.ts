import { HandlingMethod, LossCause, LossStage, RecoveryRoute, Waste, WasteValuation } from '../../types'

import { tr, trEnum, locale } from '../../i18n'
/** Display labels for the backend's waste enums (the values themselves come from the API) */

export const WASTE_TYPES = ['rotten', 'damaged', 'overripe', 'unused_parts', 'other'] as const
export const CLASSIFICATIONS = ['compostable', 'recyclable', 'non-recyclable'] as const

const WASTE_TYPE_LABEL: Record<string, string> = {
  rotten: tr("Rotten"), damaged: tr("Damaged"), overripe: tr("Overripe"), unused_parts: tr("Unused Parts"), other: tr("Other"),
}
const CLASSIFICATION_LABEL: Record<string, string> = {
  compostable: tr("Compostable"), recyclable: tr("Recyclable"), 'non-recyclable': tr("Non-recyclable"),
}
export const typeLabel = (t: string) => WASTE_TYPE_LABEL[t] ?? trEnum(t)
export const classLabel = (c: string) => CLASSIFICATION_LABEL[c] ?? c

/** Why the fruit was lost; kept separate from the waste type */
export const LOSS_CAUSES: { value: LossCause; label: string }[] = [
  { value: 'rodent_attack',   label: tr("Rodent Attack") },
  { value: 'other_pest',      label: tr("Other Pest Damage") },
  { value: 'physical_damage', label: tr("Physical Damage") },
  { value: 'overripening',    label: tr("Overripening") },
  { value: 'disease_decay',   label: tr("Disease / Decay") },
  { value: 'handling_damage', label: tr("Handling Damage") },
  { value: 'other_unknown',   label: tr("Other / Unknown") },
]
export const causeLabel = (c?: string | null) =>
  c ? LOSS_CAUSES.find((x) => x.value === c)?.label ?? trEnum(c) : tr("Not recorded")

export const HANDLING_METHODS: { value: HandlingMethod; label: string }[] = [
  { value: 'animal_feed',   label: tr("Animal Feed") },
  { value: 'composting',    label: tr("Composting") },
  { value: 'processing',    label: tr("Processing") },
  { value: 'safe_disposal', label: tr("Safe Disposal") },
  { value: 'other',         label: tr("Other") },
]
export const methodLabel = (m?: string | null) => HANDLING_METHODS.find((x) => x.value === m)?.label ?? null

/** The recorded handling: the standard method, or the free text of an older record */
export const handlingLabel = (w: Pick<Waste, 'handling_method' | 'disposal_method'>) =>
  methodLabel(w.handling_method) ?? (w.disposal_method?.trim() || null)

/** When the loss arose; decides whether it changes batch stock */
export const LOSS_STAGES: { value: LossStage; label: string; hint: string }[] = [
  { value: 'grading',      label: tr("Found at grading"),  hint: tr("Already counted as rejected on the batch. Stock does not change.") },
  { value: 'post_grading', label: tr("After grading"),     hint: tr("A new loss from graded stock. It is taken off the batch's available stock.") },
  { value: 'operational',  label: tr("Operational waste"), hint: tr("Not extra harvested fruit, e.g. crowns trimmed while packing. Stock does not change.") },
]
export const stageLabel = (s?: string | null) =>
  LOSS_STAGES.find((x) => x.value === s)?.label ?? tr("Not specified (older record)")

/** Illustration for a handling method */
export const METHOD_ROUTE: Record<HandlingMethod, RecoveryRoute> = {
  animal_feed: 'feed', composting: 'compost', processing: 'processing', safe_disposal: 'dispose', other: 'review',
}

/** Route colour dot, kept restrained */
export const ROUTE_DOT: Record<RecoveryRoute, string> = {
  processing: 'bg-amber-500',
  low_grade:  'bg-orange-500',
  feed:       'bg-teal-500',
  compost:    'bg-green-600',
  dispose:    'bg-gray-500',
  review:     'bg-gray-300',
}

export const CURRENCY = 'RM'

export const money = (n: number) =>
  `${n < 0 ? '−' : ''}${CURRENCY} ${Math.abs(n).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** Net benefit, or "Not estimated" when the farm has no rate for the method */
export const formatValuation = (v?: WasteValuation | null) =>
  v && v.estimated && v.net_benefit != null ? money(v.net_benefit) : tr("Not estimated")

/**
 * Display-only mirror of the backend valuation (waste_rules.valuation):
 * quantity x the farm's configured RM/kg rates; not estimated without a rate.
 */
export function valuationFor(
  quantityKg: number, method: HandlingMethod | null | undefined, rates: { method: HandlingMethod; revenue_per_kg: number | null; saving_per_kg: number | null; cost_per_kg: number | null }[],
): WasteValuation {
  const base: WasteValuation = { method: method ?? null, estimated: false, revenue: null, savings: null, handling_cost: null, net_benefit: null }
  const r = method ? rates.find((x) => x.method === method) : undefined
  if (!r || (r.revenue_per_kg == null && r.saving_per_kg == null && r.cost_per_kg == null)) return base
  const part = (rate: number | null) => (rate == null ? null : Math.round(quantityKg * rate * 100) / 100)
  const revenue = part(r.revenue_per_kg), savings = part(r.saving_per_kg), cost = part(r.cost_per_kg)
  return { ...base, estimated: true, revenue, savings, handling_cost: cost,
    net_benefit: Math.round(((revenue ?? 0) + (savings ?? 0) - (cost ?? 0)) * 100) / 100 }
}
