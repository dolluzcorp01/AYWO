// S-06 Tree (wireframes A8, A9, B3, C1 for family). One screen with a view switch, as on the wireframes.
import { useLocalSearchParams } from 'expo-router';
import { useRouter } from '@/lib/router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';
import { PageLoader } from '@/components/Loaders';
import { SearchIcon, ShareIcon, HistoryIcon } from '@/components/Icons';
import { Screen } from '@/components/Screen';
import { TabBar } from '@/components/TabBar';
import { Text } from '@/components/Text';
import { TextButton } from '@/components/ui';
import { useErrorText } from '@/lib/errors';
import { canShare, canSeeHistory } from '@/tree/roles';
import { FamilyGuideCard } from '@/tree/FamilyGuideCard';
import { MyView } from '@/tree/MyView';
import { NamesTree } from '@/tree/NamesTree';
import { SeeAsPicker } from '@/tree/SeeAsPicker';
import { useTreeView } from '@/tree/useTreeView';
import type { TreeMode } from '@/tree/useTreeView';
import { ViewSwitch } from '@/tree/ViewSwitch';
import { colors, fonts, minTapSize } from '@/theme/tokens';

export default function TreeScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const errorText = useErrorText();
  const [mode, setMode] = useState<TreeMode>('mine');
  const [seeAsId, setSeeAsId] = useState<string | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);

  const query = useTreeView(id, mode, i18n.language, seeAsId);
  const data = query.data;
  // A branch share can point at a card outside the branch, which is not in nodes. That person has no 'My view'.
  const viewerId = data?.viewer_person_id && data.nodes.some((n) => n.id === data.viewer_person_id) ? data.viewer_person_id : null;
  const canSeeAs = data?.role === 'creator' || data?.role === 'co_creator';

  // Someone who has not found their own card yet has no 'My view' (for example a Creator who skipped A7).
  useEffect(() => {
    if (data && !viewerId && mode === 'mine') setMode('names');
  }, [data, viewerId, mode]);

  // A new viewpoint starts with that person in the centre.
  useEffect(() => {
    setFocusId(viewerId);
  }, [viewerId]);


  function changeMode(next: TreeMode) {
    if (next === 'see_as') {
      setPicking(true);
      return;
    }
    setSeeAsId(null);
    setMode(next);
  }

  const here = { treeId: id, mode, ...(seeAsId ? { seeAs: seeAsId } : {}) };
  const openPerson = (personId: string) => router.push({ pathname: '/person/[personId]', params: { personId, ...here } });
  const askWord = (personId: string) => router.push({ pathname: '/word/[personId]', params: { personId, ...here } });
  const addTo = (personId: string) => router.push({ pathname: '/add/[treeId]', params: { treeId: id, anchor: personId } });

  const seeingAsName = mode === 'see_as' ? data?.nodes.find((n) => n.id === viewerId)?.name : undefined;
  const subtitle = seeingAsName ? t('tree.seeingAs', { name: seeingAsName }) : mode === 'names' ? t('tree.namesHelp') : t('tree.myViewHelp');

  return (
    <Screen flush>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <View style={styles.titleText}>
            <Text style={styles.eyebrow}>{t('tabs.family')}</Text>
            {/* Two lines: beside three buttons, one line cut "Ravi Kumar family" down to "Ravi Kumar f…" on a phone. */}
            <Text accessibilityRole="header" style={styles.title} numberOfLines={2}>{data?.tree.name ?? ''}</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('search.title')}
            onPress={() => router.push({ pathname: '/search/[treeId]', params: { treeId: id } })}
            style={styles.iconButton}
          >
            <SearchIcon color={colors.text} />
          </Pressable>
          {/* The whole tree's History: the only way to bring back someone who was removed, since their card is gone. */}
          {canSeeHistory(data?.role) ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('history.title')}
              onPress={() => router.push({ pathname: '/history/[treeId]', params: { treeId: id } })}
              style={styles.iconButton}
            >
              <HistoryIcon color={colors.text} />
            </Pressable>
          ) : null}
          {canShare(data?.role) ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('share.action')}
              onPress={() => router.push({ pathname: '/share/[treeId]', params: { treeId: id } })}
            >
              <View style={styles.iconButton}>
                <ShareIcon color={colors.text} />
              </View>
            </Pressable>
          ) : null}
        </View>
        <View style={styles.switchWrap}>
          <ViewSwitch mode={mode} onChange={changeMode} canSeeAs={canSeeAs} hasOwnPlace={!!viewerId || mode === 'see_as'} />
        </View>
        {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
        {data && data.role !== 'creator' && data.role !== 'none' ? (
          <Pressable
            accessibilityRole="link"
            onPress={() => router.push({ pathname: '/roles', params: { role: data.role } })}
            style={({ hovered }: { hovered?: boolean }) => [styles.yourRole, hovered && styles.yourRoleHover]}
          >
            <Text style={styles.yourRoleText}>
              {t(`roles.yours.${data.role}`)} <Text style={styles.yourRoleLink}>{t('roles.whatCanI')}</Text>
            </Text>
          </Pressable>
        ) : null}
      </View>

      {query.isError ? (
        <View style={styles.centre}>
          <Text style={styles.message}>{errorText(query.error)}</Text>
          <TextButton label={t('tree.tryAgain')} onPress={() => void query.refetch()} />
        </View>
      ) : !data ? (
        <View style={styles.centre}>
          <PageLoader label={t('tree.loading')} />
        </View>
      ) : data.nodes.length === 0 ? (
        <View style={styles.centre}>
          <Text style={styles.message}>{t('tree.empty')}</Text>
        </View>
      ) : mode === 'names' ? (
        <NamesTree data={data} viewerId={viewerId} onOpenPerson={openPerson} />
      ) : viewerId ? (
        <MyView
          data={data}
          viewerId={viewerId}
          focusId={focusId && data.nodes.some((n) => n.id === focusId) ? focusId : viewerId}
          seeingAs={mode === 'see_as'}
          onFocus={setFocusId}
          onOpenPerson={openPerson}
          onAskWord={askWord}
          onShowAll={() => changeMode('names')}
          onAdd={mode === 'see_as' ? undefined : addTo}
        >
          {mode === 'mine' ? <FamilyGuideCard treeId={id} tree={data} me={viewerId} /> : null}
        </MyView>
      ) : null}

      <TabBar active="family" treeId={id} anchorId={focusId} />

      {data ? (
        <SeeAsPicker
          visible={picking}
          people={data.nodes}
          onClose={() => setPicking(false)}
          onPick={(personId) => {
            setPicking(false);
            setSeeAsId(personId);
            setMode('see_as');
          }}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 10, gap: 12 },
  switchWrap: { width: '100%', maxWidth: 520, alignSelf: 'center' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  titleText: { flex: 1, minWidth: 0 },
  eyebrow: { color: colors.muted, fontFamily: fonts.bold, fontSize: 11, letterSpacing: 1.2, textTransform: 'uppercase' },
  title: { color: colors.text, fontFamily: fonts.extrabold, fontSize: 28, letterSpacing: -0.9, lineHeight: 34 },
  yourRole: { marginTop: 8, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 12, backgroundColor: colors.tint, cursor: 'pointer' },
  yourRoleHover: { backgroundColor: colors.line },
  yourRoleText: { color: colors.text, fontFamily: fonts.medium, fontSize: 13 },
  yourRoleLink: { color: colors.relation, fontFamily: fonts.bold, textDecorationLine: 'underline' },
  subtitle: { color: colors.muted, fontFamily: fonts.medium, fontSize: 13, lineHeight: 18, textAlign: 'center' },
  iconButton: {
    width: minTapSize,
    height: minTapSize,
    borderRadius: minTapSize / 2,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centre: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  message: { color: colors.text, fontFamily: fonts.semibold, fontSize: 15, textAlign: 'center' },
});
