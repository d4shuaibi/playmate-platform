import { createContext, useContext } from "react";
export type Task = {
  owner?: string;
  recipient?: string;
  nextAt?: string;
  stage: string;
  revision: number;
};
export type Row = {
  id: string;
  no: string;
  title: string;
  flags: string[];
  event: string;
  read: boolean;
  age: number;
  task?: Task;
  priority: number;
  revision: number;
};
export type Log = { actor: string; kind: string; text: string; createdAt: string; orderId: string };
export type Board = {
  actor: string;
  manager: boolean;
  cases: number;
  rows: Row[];
  logs: Log[];
  resources: Record<string, number>;
  library?: { templates: string; guide: string };
  peak: Record<string, number>;
  staff: {
    score?: string;
    username: string;
    displayName: string;
    shift?: string;
    duty: boolean;
    load: number;
    handled: number;
    closed: number;
    response?: number;
  }[];
};
export const Context = createContext<{
  board?: Board;
  refresh: () => void;
  send: (body: object) => Promise<boolean>;
  offline: boolean;
}>({ refresh: () => {}, send: () => Promise.resolve(false), offline: false });
export const useDesk = () => useContext(Context);
