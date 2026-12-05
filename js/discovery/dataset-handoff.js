/*
  dataset-handoff.js - One-shot dataset transfer into a module page.

  No localStorage and no boot-time restore. A dataset is written only when a
  user follows a link to a module page, and the receiving page consumes and
  clears it immediately. An optional cross-module context (the active filters
  from the source page) travels beside the dataset and is consumed the same way.
*/

const HANDOFF_KEY = 'pathomap-module-dataset';
const CONTEXT_KEY = 'pathomap-module-context';
const CONTEXT_TTL_MS = 5 * 60 * 1000;

export function queueDatasetForModule(dataset) {
  try {
    // A plain nav link always starts a fresh context.
    sessionStorage.removeItem(CONTEXT_KEY);
    sessionStorage.setItem(HANDOFF_KEY, JSON.stringify(dataset));
  } catch (error) {
    console.warn('Could not queue dataset for module page.', error);
  }
}

export function queueDatasetWithContext(dataset, context = null) {
  queueDatasetForModule(dataset);
  if (!context) return;

  try {
    sessionStorage.setItem(CONTEXT_KEY, JSON.stringify({
      ...context,
      queued_at: Date.now(),
    }));
  } catch (error) {
    console.warn('Could not queue module context.', error);
  }
}

export function consumeQueuedDataset() {
  try {
    const raw = sessionStorage.getItem(HANDOFF_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(HANDOFF_KEY);
    return JSON.parse(raw);
  } catch (error) {
    console.warn('Could not read queued dataset for module page.', error);
    return null;
  }
}

export function consumeModuleContext(targetId) {
  try {
    const raw = sessionStorage.getItem(CONTEXT_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(CONTEXT_KEY);

    const context = JSON.parse(raw);
    if (!context || (targetId && context.to !== targetId)) return null;

    const queuedAt = Number(context.queued_at);
    if (Number.isFinite(queuedAt) && Date.now() - queuedAt > CONTEXT_TTL_MS) return null;

    return context;
  } catch (error) {
    console.warn('Could not read queued module context.', error);
    return null;
  }
}

export function clearModuleContext() {
  try {
    sessionStorage.removeItem(CONTEXT_KEY);
  } catch (error) {
    console.warn('Could not clear module context.', error);
  }
}
