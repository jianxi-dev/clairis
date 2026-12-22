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

export const useCommandConfirmStore = create<CommandConfirmState>(
  (set, get) => ({
    pending: null,
    ask: (request) => set({ pending: request }),
    confirm: () => {
      const pending = get().pending;
      set({ pending: null });
      pending?.run();
    },
    cancel: () => set({ pending: null }),
  }),
);
