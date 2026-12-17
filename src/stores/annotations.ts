import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import type { Annotation } from '../types';
import { DEFAULT_ANNOTATION_COLOR, isAnnotationColor } from '../lib/annotations';
import { generateUuidV4 } from '../lib/library';
import { useReaderStore } from './reader';

export interface CreateAnnotationInput {
  anchor: string;
  selectedText: string;
  note?: string;
  color?: string;
}

export interface AnnotationsState {
  bookId: string | null;
  annotations: Annotation[];
  loaded: boolean;
  loadForBook: (bookId: string | null) => Promise<void>;
  create: (input: CreateAnnotationInput) => Promise<Annotation | null>;
  update: (id: string, changes: { note?: string; color?: string }) => Promise<boolean>;
  remove: (id: string) => Promise<boolean>;
  reset: () => void;
}

function errorDetail(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const useAnnotationsStore = create<AnnotationsState>((set, get) => ({
  bookId: null,
  annotations: [],
  loaded: false,

  loadForBook: async (bookId) => {
    if (!bookId) {
      set({ bookId: null, annotations: [], loaded: true });
      return;
    }
    set({ bookId, annotations: [], loaded: false });
    try {
      const annotations = await invoke<Annotation[]>('list_annotations', { bookId });
      // Ignore stale responses if another book became current meanwhile.
      if (get().bookId !== bookId) return;
      set({ annotations, loaded: true });
    } catch (error) {
      console.warn('Failed to load annotations', error);
      if (get().bookId !== bookId) return;
      set({ annotations: [], loaded: true });
      useReaderStore
        .getState()
        .showError('Could not load annotations', errorDetail(error));
    }
  },

  create: async (input) => {
    const bookId = get().bookId;
    if (!bookId) return null;
    const color = isAnnotationColor(input.color) ? input.color : DEFAULT_ANNOTATION_COLOR;
    const annotation: Annotation = {
      id: generateUuidV4(),
      bookId,
      anchor: input.anchor,
      selectedText: input.selectedText,
      note: input.note ?? '',
      color,
      createdAt: new Date().toISOString(),
    };
    try {
      const saved = await invoke<Annotation>('create_annotation', { annotation });
      if (get().bookId === bookId) {
        set((state) => ({
          annotations: [...state.annotations, saved].sort((a, b) =>
            a.createdAt.localeCompare(b.createdAt),
          ),
        }));
      }
      return saved;
    } catch (error) {
      console.warn('Failed to save annotation', error);
      useReaderStore.getState().showError('Could not save highlight', errorDetail(error));
      return null;
    }
  },

  update: async (id, changes) => {
    const existing = get().annotations.find((annotation) => annotation.id === id);
    if (!existing) return false;
    const note = changes.note ?? existing.note;
    const color = changes.color ?? existing.color;
    if (!isAnnotationColor(color)) {
      useReaderStore.getState().showError('Could not update annotation', `Unsupported color: ${color}`);
      return false;
    }
    try {
      const updated = await invoke<Annotation>('update_annotation', { id, note, color });
      set((state) => ({
        annotations: state.annotations.map((annotation) =>
          annotation.id === id ? updated : annotation,
        ),
      }));
      return true;
    } catch (error) {
      console.warn('Failed to update annotation', error);
      useReaderStore.getState().showError('Could not update annotation', errorDetail(error));
      return false;
    }
  },

  remove: async (id) => {
    try {
      await invoke('delete_annotation', { id });
      set((state) => ({
        annotations: state.annotations.filter((annotation) => annotation.id !== id),
      }));
      return true;
    } catch (error) {
      console.warn('Failed to delete annotation', error);
      useReaderStore.getState().showError('Could not delete annotation', errorDetail(error));
      return false;
    }
  },

  reset: () => set({ bookId: null, annotations: [], loaded: false }),
}));
