import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ScreenHeader } from '@/components/ScreenHeader';
import { Button, EmptyState, ListGroup, ListItem, Screen, Skeleton } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';

/** People you blocked; unblocking makes you visible to each other again. */
export default function Blocked() {
  const { t, i18n } = useTranslation();
  const list = useQuery({ queryKey: ['safety', 'blocked'], queryFn: api.safety.blocked });
  const unblock = useMutation({
    mutationFn: (id: string) => api.safety.unblock(id),
    onSuccess: () => void list.refetch(),
  });

  return (
    <Screen scroll>
      <ScreenHeader title={t('safety.blockedTitle')} />
      {list.isLoading ? (
        <Skeleton height={120} />
      ) : (list.data ?? []).length === 0 ? (
        <EmptyState icon="ban-outline" title={t('safety.blockedEmpty')} />
      ) : (
        <ListGroup>
          {(list.data ?? []).map((b) => (
            <ListItem
              key={b.userId}
              icon="person-circle-outline"
              title={b.displayName}
              subtitle={formatDate(b.blockedAt, i18n.language)}
              right={
                <Button
                  label={t('safety.unblock')}
                  size="sm"
                  variant="ghost"
                  loading={unblock.isPending && unblock.variables === b.userId}
                  onPress={() => unblock.mutate(b.userId)}
                />
              }
            />
          ))}
        </ListGroup>
      )}
    </Screen>
  );
}
