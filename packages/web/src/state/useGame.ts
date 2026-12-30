import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { GameClient } from './clientStore';
export function useGame(roomId: string, token: string) {
  const client = useMemo(() => new GameClient(roomId, token), [roomId, token]);
  const state = useSyncExternalStore(client.subscribe, client.getSnapshot, client.getSnapshot);
  useEffect(() => {
    client.start();
    return () => client.stop();
  }, [client]);
  return { state, client };
}
