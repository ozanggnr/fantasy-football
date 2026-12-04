import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../lib/api';
import { toast } from '../lib/toast';
import { Button } from './ui';

/** Ends the session and clears every cached answer so the next person on this phone sees nothing of yours. */
export function LogoutButton() {
  const queryClient = useQueryClient();
  const logout = useMutation({
    mutationFn: () => api.post<void>('/auth/logout'),
    onSuccess: () => queryClient.clear(),
    onError: (error) => toast(errorMessage(error), 'error'),
  });
  return (
    <Button variant="ghost" busy={logout.isPending} onClick={() => logout.mutate()}>
      Sign out
    </Button>
  );
}
