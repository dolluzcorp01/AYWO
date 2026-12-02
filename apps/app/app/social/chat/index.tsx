// P2 chat list. AYWO Plus only: without it the server refuses and Gate shows the way to Plus.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from '@/lib/router';
import { useTranslation } from 'react-i18next';
import { EmptyState, PrimaryButton } from '@/components/ui';
import { api } from '@/lib/api';
import { useTimeAgo } from '@/lib/time';
import { InviteFamily } from '@/social/InviteFamily';
import { Gate, Note, Page, Row, RowSign, useListSearch, useName } from '@/social/parts';
import { Avatar } from '@/components/Avatar';
import { FriendsIcon } from '@/components/Icons';
import { TabBar } from '@/components/TabBar';
import type { ChatRow } from '@/social/types';
import { FETCH_WHEN_OFFLINE_MS, useChatSocket } from '@/social/useChatSocket';

export default function ChatList() {
  const { t } = useTranslation();
  const router = useRouter();
  const client = useQueryClient();
  const ago = useTimeAgo();
  const showName = useName();
  const search = useListSearch<ChatRow>((chat) => showName(chat.name));
  // Fetched again on every new message, and whenever the live connection comes back: messages that arrived while it
  // was down are not sent again, so the list would otherwise stay old.
  const connected = useChatSocket(
    () => client.invalidateQueries({ queryKey: ['chats'] }),
    () => client.invalidateQueries({ queryKey: ['chats'] }),
  );
  const chats = useQuery({
    queryKey: ['chats'],
    queryFn: () => api.rpc<ChatRow[]>('chat_list'),
    refetchInterval: connected ? false : FETCH_WHEN_OFFLINE_MS,
  });

  function preview(chat: ChatRow): string {
    const last = chat.last;
    if (!last) return t('social.chat.noMessagesYet');
    if (last.deleted) return t('social.chat.deleted');
    if (last.media_kind === 'photo') return t('social.chat.photo');
    if (last.media_kind === 'voice') return t('social.chat.voiceNote');
    return last.body ?? '';
  }

  return (
    // Chat is one of the four tabs, so the bar stays on screen here. Without it, anyone who opened Chat and did not
    // have AYWO Plus landed on the Plus message with no way on but Back.
    <Page title={t('social.chat.title')} subtitle={t('social.chat.subtitle')} footer={<TabBar active="chat" />}>
      <Gate query={chats} plusMessage={t('social.chat.plusBody')}>
        {(list) => (
          <>
            <PrimaryButton label={t('social.chat.new')} onPress={() => router.push('/social/chat/new')} />
            {list.length === 0 ? (
              <InviteFamily title={t('social.chat.inviteTitle')} help={t('social.chat.inviteHelp')} fallback={<EmptyState message={t('social.chat.empty')} />} />
            ) : null}
            {search.box(list)}
            {search.nothing(list) ? <Note>{t('search.nothing')}</Note> : null}
            {search.filter(list).map((chat, i) => (
              <Row
                key={chat.id}
                index={i}
                // A face for a person, the family sign for a group: the list is found by eye, not by reading.
                lead={chat.kind === 'group' ? <RowSign icon={FriendsIcon} /> : <Avatar personId={chat.other_id ?? chat.id} size={46} name={showName(chat.name)} />}
                title={showName(chat.name)}
                subtitle={preview(chat)}
                meta={chat.last_message_at ? ago(chat.last_message_at) : null}
                fresh={chat.unread > 0}
                badge={chat.unread}
                onPress={() => router.push({ pathname: '/social/chat/[id]', params: { id: chat.id } })}
              />
            ))}
          </>
        )}
      </Gate>
    </Page>
  );
}
