import { create } from "zustand";

export interface CommandConfirmRequest {
  label: string;
  pluginLabel: string;
  confirmation: string;
  run: () => void;
}

interface CommandConfirmState {
  pending: CommandConfirmRequest | null;
  ask: (request: CommandConfirmRequest) => void;
  confirm: () => void;
  cancel: () => void;
}

export const useCommandConfirmStore = create<CommandConfirmState>((set) => ({
  pending: null,
  ask: (request) => set({ pending: request }),
  confirm: () =>
    set((state) => {
      state.pending?.run();
      return { pending: null };
    }),
  cancel: () => set({ pending: null }),
}));
