// E2 / S-08: a new person (from E1) or changing an existing one. Name is the only required thing.
import { useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { useRouter } from '@/lib/router';
import { useEffect, useRef, useState } from 'react';
import type { ComponentRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Image, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import type { LayoutChangeEvent } from 'react-native';
import { Avatar } from '@/components/Avatar';
import { ContactsIcon, PlusIcon } from '@/components/Icons';
import { Screen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { DateField, DatePickButton } from '@/components/DateTimeField';
import { PhoneField } from '@/components/PhoneField';
import { showToast } from '@/components/Toast';
import { bestNumber, canPickContact, ContactsDenied, pickContact } from '@/lib/pickContact';
import type { PickedContact } from '@/lib/pickContact';
import { Card, Checkbox, ConfirmDialog, ErrorText, Field, Label, Loading, LoadFailed, Pills, PrimaryButton, SecondaryButton, SmallButton, TextButton, TopBar } from '@/components/ui';
import { uploadFile } from '@/lib/api';
import type { PickedFile } from '@/lib/api';
import { dateFromBox, dateToText, normalizeContact, parseDateText } from '@/lib/contacts';
import { errorCode, useErrorText } from '@/lib/errors';
import { useLeaveGuard } from '@/lib/leaveGuard';
import { pickPhoto } from '@/lib/pick';
import { track } from '@/lib/track';
import { asName } from '@/voice/speech';
import { useVoiceInput } from '@/voice/useVoiceInput';
import { VoiceButton } from '@/voice/VoiceButton';
import { deleteContact, deletePerson, refreshFamilyDates, savePerson, saveWeddingDate, setContact, useAddRelative, useContactsForEdit } from '@/tree/useEdit';
import type { ContactKind, LinkKind, PersonFields, Relation } from '@/tree/useEdit';
import { AlsoParentOf } from '@/tree/AlsoParentOf';
import { alsoChildCandidates } from '@/tree/alsoChildren';
import { useTreeView } from '@/tree/useTreeView';
import type { TreeNode } from '@/tree/useTreeView';
import { colors, fonts, minTapSize } from '@/theme/tokens';

interface Form {
  name: string;
  nameUnknown: boolean;
  gender: string;
  living: string;
  born: string;
  died: string;
  birthOrder: number | null;
  birthPlace: string;
  deathPlace: string;
  notes: string;
}

const EMPTY: Form = {
  name: '',
  nameUnknown: false,
  gender: 'unknown',
  living: 'living',
  born: '',
  died: '',
  birthOrder: null,
  birthPlace: '',
  deathPlace: '',
  notes: '',
};

function formFrom(node: TreeNode): Form {
  return {
    name: node.nameUnknown ? '' : node.name,
    nameUnknown: node.nameUnknown,
    gender: node.gender,
    living: node.living,
    born: dateToText(node.birthDate, node.birthPrecision),
    died: dateToText(node.deathDate, node.deathPrecision),
    birthOrder: node.birthOrder,
    birthPlace: node.birthPlace ?? '',
    deathPlace: node.deathPlace ?? '',
    notes: node.notes ?? '',
  };
}

type Contacts = Record<ContactKind, string>;
/** Today on this phone as "2026-12-25": nobody is born, married or lost after today. */
function todayText(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

type BadField = 'name' | 'born' | 'died' | 'wedding' | ContactKind;
const NO_CONTACTS: Contacts = { mobile: '', whatsapp: '', email: '' };

export default function PersonDetails() {
  const params = useLocalSearchParams<{
    treeId: string;
    personId?: string;
    anchor?: string;
    relation?: Relation;
    union?: string;
    linkKind?: LinkKind;
    /** Started from the family guide or quick-add: Mother and Father come with the gender already chosen. */
    gender?: 'male' | 'female';
    /**
     * Where to go after saving. 'guide': back to the family guide. 'here': back to the screen underneath (the
     * "Add your family" card on the tree or on Home). Left out: the add screen is underneath, so go to the tree.
     */
    back?: 'guide' | 'here';
    /** 'card': opened from this person's own card, which is underneath. Removing the person must take it away too. */
    from?: 'card';
    /** Adding a parent from the add screen: the brothers and sisters already ticked there, comma separated. */
    also?: string;
  }>();
  const { treeId, personId } = params;
  const editing = !!personId;
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const client = useQueryClient();
  const errorText = useErrorText();

  const tree = useTreeView(treeId, 'mine', i18n.language, null);
  const stored = useContactsForEdit(personId);
  // Adding: the same question about the person this relative hangs on. The server answers only for those who may
  // write there directly, so a refusal means this add will go to the Creator as a request.
  const anchorRights = useContactsForEdit(editing ? undefined : params.anchor);
  const add = useAddRelative(treeId);
  const node = personId ? tree.data?.nodes.find((n) => n.id === personId) : undefined;
  const anchorNode = params.anchor ? tree.data?.nodes.find((n) => n.id === params.anchor) : undefined;

  const [form, setForm] = useState<Form>(() => (params.gender ? { ...EMPTY, gender: params.gender } : EMPTY));
  const [contacts, setContacts] = useState<Contacts>(NO_CONTACTS);
  const [photo, setPhoto] = useState<PickedFile | null>(null);
  // "Remove photo" was pressed: the saved photo goes when Save is pressed.
  const [noPhoto, setNoPhoto] = useState(false);
  // Anything typed or picked since the form opened: Back then asks before throwing it away.
  const touched = useRef(false);
  // The same thing as state, so the phone's own back button and the browser's Back ask too.
  const [dirty, setDirty] = useState(false);
  const guard = useLeaveGuard(dirty);
  function touch() {
    touched.current = true;
    setDirty(true);
  }
  const [more, setMore] = useState(false);
  // "Born before their parent?" was asked and the person said the years are right.
  const [ageAsk, setAgeAsk] = useState(false);
  const agesChecked = useRef(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // The box the last problem was about, outlined in red until it is changed.
  const [badField, setBadField] = useState<BadField | null>(null);
  // Where each box sits in the scrolling form, so the one with a problem can be brought into view.
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const fieldY = useRef<Partial<Record<BadField, number>>>({});
  const mark = (field: BadField) => (event: LayoutChangeEvent) => {
    fieldY.current[field] = event.nativeEvent.layout.y;
  };
  // WhatsApp on the same number as the mobile: one tick instead of typing it twice.
  const [sameWhatsapp, setSameWhatsapp] = useState(false);
  const [clash, setClash] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [loadedVersion, setLoadedVersion] = useState<number | null>(null);
  // Wedding dates as typed, by couple. 'new' is the couple being made when adding a husband or wife.
  const [weddings, setWeddings] = useState<Record<string, string>>({});
  // Brothers and sisters unticked for 'Also the parent of' (everyone offered starts ticked).
  const [unticked, setUnticked] = useState<string[] | null>(null);

  // Fill the form once, and again only when the person asks for the latest after a clash.
  useEffect(() => {
    if (node && loadedVersion === null) {
      const loaded = formFrom(node);
      // Naming the "unknown parent" as Mother or Father: the gender comes with it, unless one is already set.
      setForm(params.gender && loaded.gender === 'unknown' ? { ...loaded, gender: params.gender } : loaded);
      setLoadedVersion(node.version);
      const typed: Record<string, string> = {};
      for (const u of tree.data?.unions ?? []) {
        if (u.kind === 'marriage' && u.partner2_id && (u.partner1_id === node.id || u.partner2_id === node.id)) typed[u.id] = dateToText(u.start_date, 'exact');
      }
      setWeddings(typed);
    }
  }, [node, loadedVersion]);

  // Once only. The same list is fetched again whenever the connection comes back, and filling the boxes each time
  // threw away a number the person was in the middle of typing.
  const contactsFilled = useRef(false);
  useEffect(() => {
    if (!stored.data || contactsFilled.current) return;
    contactsFilled.current = true;
    const next = { ...NO_CONTACTS };
    for (const c of stored.data) if (!next[c.kind] && c.value) next[c.kind] = c.value;
    const same = !!next.mobile && !!next.whatsapp && normalizeContact('mobile', next.mobile) === normalizeContact('whatsapp', next.whatsapp);
    setContacts(next);
    setSameWhatsapp(same);
    if ((next.whatsapp && !same) || next.email) setMore(true);
  }, [stored.data]);

  // A problem with one box is written once, right under that box, and the form scrolls to it. (It used to show
  // at the foot of the form and again in the popup at the top: the same words twice.) A short wait lets a box
  // that was folded away under "More" take its place first.
  useEffect(() => {
    if (!badField) return;
    const timer = setTimeout(() => {
      const y = fieldY.current[badField];
      if (y !== undefined) scroller.current?.scrollTo({ y: Math.max(0, y - 16), animated: true });
    }, 120);
    return () => clearTimeout(timer);
  }, [badField]);

  function changeContact(kind: ContactKind, value: string) {
    touch();
    setContacts((now) => ({ ...now, [kind]: value, ...(kind === 'mobile' && sameWhatsapp ? { whatsapp: value } : {}) }));
    if (badField === kind || (kind === 'mobile' && sameWhatsapp && badField === 'whatsapp')) setBadField(null);
    setFailure(null);
  }

  /** A contact fills the name (unless one is typed already) and the mobile number. */
  function applyPicked(picked: PickedContact, number: string | null) {
    if (picked.name && !form.name.trim()) {
      setForm((now) => ({ ...now, name: picked.name, nameUnknown: false }));
      if (badField === 'name') setBadField(null);
    }
    if (number) changeContact('mobile', number);
  }

  async function fillFromContacts() {
    try {
      const picked = await pickContact();
      if (!picked) return;
      const number = bestNumber(picked);
      if (!number) showToast('error', t('phoneField.contactNoNumber'));
      applyPicked(picked, number);
    } catch (error) {
      showToast('error', t(error instanceof ContactsDenied ? 'phoneField.contactsDenied' : 'phoneField.contactsFailed'));
    }
  }

  function setWhatsappSame(on: boolean) {
    setSameWhatsapp(on);
    setContacts((now) => ({ ...now, whatsapp: on ? now.mobile : '' }));
    if (badField === 'whatsapp') setBadField(null);
  }

  const treeHref = { pathname: '/tree/[id]' as const, params: { id: treeId } };

  /** One screen back. A reloaded web page has nothing behind it, so the tree (or the family guide) instead of a dead end. */
  function leave() {
    guard.release();
    if (router.canGoBack()) router.back();
    else if (params.back === 'guide') router.replace({ pathname: '/guide/[treeId]', params: { treeId } });
    else router.replace(treeHref);
  }

  /**
   * After adding someone. Each way in says where it came from: the guide and the "Add your family" card are right
   * underneath, so one step back. Otherwise the add screen is underneath: back to the tree wherever it sits in
   * the stack, taking the add screen away too. With no tree behind (a reloaded web page), this screen becomes the tree.
   */
  function backToTree() {
    if (params.back === 'guide' || params.back === 'here') leave();
    else {
      guard.release();
      router.dismissTo(treeHref);
    }
  }

  // Speak the name instead of typing it. English names get capitals; Tamil script is left as it is.
  const nameVoice = useVoiceInput(form.name, (v) => change('name', v), { shape: asName });

  function change<K extends keyof Form>(key: K, value: Form[K]) {
    touch();
    setForm((now) => ({ ...now, [key]: value }));
    setFailure(null);
    if ((key === 'name' || key === 'nameUnknown') && badField === 'name') setBadField(null);
    if ((key === 'born' || key === 'died') && badField === key) setBadField(null);
  }

  async function choosePhoto() {
    try {
      const picked = await pickPhoto();
      if (picked) {
        touch();
        setPhoto(picked);
        setNoPhoto(false);
      }
    } catch (error) {
      setFailure(errorText(error));
    }
  }

  async function loadLatest() {
    setClash(false);
    setFailure(null);
    await tree.refetch();
    setLoadedVersion(null);
  }

  /** Everything the form holds, as columns. Failing a check returns a message instead. */
  function fieldsFromForm(): { fields: PersonFields } | { problem: string; field: BadField } {
    const name = form.name.trim();
    if (!form.nameUnknown && !name) return { problem: t('details.nameNeeded'), field: 'name' };
    // A box left as it was opened saves the stored date untouched: "about 1950" stays "about", a month stays a month.
    const birth = dateFromBox(form.born, node ? { date: node.birthDate, precision: node.birthPrecision } : null);
    if (!birth) return { problem: t('details.badDate'), field: 'born' };
    const death = dateFromBox(form.died, node ? { date: node.deathDate, precision: node.deathPrecision } : null);
    if (!death) return { problem: t('details.badDate'), field: 'died' };
    // Today on this phone. A birth in 2090 or a death before the birth is a slip of the finger: said here, at the box.
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    if (birth.date && birth.date > today) return { problem: t('details.dateInFuture'), field: 'born' };
    if (form.living === 'deceased' && death.date) {
      if (death.date > today) return { problem: t('details.dateInFuture'), field: 'died' };
      // Years only: "born 1950, died about 1950" is fine.
      if (birth.date && death.date.slice(0, 4) < birth.date.slice(0, 4)) return { problem: t('details.diedBeforeBorn'), field: 'died' };
    }
    return {
      fields: {
        // Stored as the plain marker the importer and add_relative also use; the screen shows 'Name not known'.
        display_name: form.nameUnknown ? 'Name unknown' : name,
        name_unknown: form.nameUnknown,
        gender: form.gender,
        living: form.living,
        birth_date: birth.date,
        birth_precision: birth.precision,
        death_date: form.living === 'deceased' ? death.date : null,
        death_precision: form.living === 'deceased' ? death.precision : null,
        birth_place: form.birthPlace.trim() || null,
        death_place: form.living === 'deceased' ? form.deathPlace.trim() || null : null,
        birth_order: form.birthOrder,
        notes: form.notes.trim() || null,
      },
    };
  }

  /** The wedding dates that changed, checked. Only a full date makes sense for an anniversary. */
  function weddingChanges(): { changes: { id: string; date: string | null }[] } | { problem: string } {
    const changes: { id: string; date: string | null }[] = [];
    for (const [id, text] of Object.entries(weddings)) {
      const before = id === 'new' ? '' : dateToText(tree.data?.unions.find((u) => u.id === id)?.start_date, 'exact');
      if (text.trim() === before) continue;
      if (!text.trim()) {
        changes.push({ id, date: null });
        continue;
      }
      const parsed = parseDateText(text);
      // Today on this phone, not in London: a wedding entered early in the morning in India is not "in the future".
      const now = new Date();
      const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      if (!parsed || parsed.precision !== 'exact' || parsed.date > today) return { problem: t('details.badWeddingDate') };
      changes.push({ id, date: parsed.date });
    }
    return { changes };
  }

  /** Makes the stored contacts match the boxes. A contact is replaced by removing the old one and adding the new. */
  async function saveContacts(id: string, plan: { kind: ContactKind; value: string; normalized: string | null }[]) {
    for (const { kind, value, normalized } of plan) {
      const old = stored.data?.find((c) => c.kind === kind);
      if ((old?.value ?? '') === value.trim()) continue;
      if (old) await deleteContact(old.id);
      if (!normalized) continue;
      try {
        await setContact(id, kind, value.trim(), normalized);
      } catch (error) {
        // The new one was refused after the old one had gone: put the old one back, so a number is never lost to a
        // failed change, and read the saved list again so the next try starts from what is really stored.
        if (old?.value) await setContact(id, kind, old.value, normalizeContact(kind, old.value) ?? old.value).catch(() => undefined);
        await stored.refetch().catch(() => undefined);
        throw error;
      }
    }
  }

  async function save() {
    const built = fieldsFromForm();
    if ('problem' in built) {
      setFailure(built.problem);
      setBadField(built.field);
      return;
    }
    const wedding = weddingChanges();
    if ('problem' in wedding) {
      setFailure(wedding.problem);
      setBadField('wedding');
      return;
    }
    const plan: { kind: ContactKind; value: string; normalized: string | null }[] = [];
    for (const kind of ['mobile', 'whatsapp', 'email'] as ContactKind[]) {
      const value = contacts[kind];
      const normalized = value.trim() ? normalizeContact(kind, value) : null;
      const unchanged = (stored.data?.find((c) => c.kind === kind)?.value ?? '') === value.trim();
      if (value.trim() && !normalized && !unchanged) {
        setFailure(t(kind === 'email' ? 'details.badEmail' : 'details.badPhone'));
        setBadField(kind);
        // The box may be folded away under "More": open it so the red box can be seen.
        if (kind !== 'mobile') setMore(true);
        return;
      }
      plan.push({ kind, value, normalized });
    }
    // A child born before their parent is nearly always a wrong year. Asked once, not refused: a step-parent or an
    // adoptive parent can be the younger one.
    if (!editing && !agesChecked.current && anchorNode?.birthDate && built.fields.birth_date) {
      const theirs = Number(anchorNode.birthDate.slice(0, 4));
      const typed = Number(built.fields.birth_date.slice(0, 4));
      const odd = params.relation === 'child' ? typed <= theirs : params.relation === 'parent' ? typed >= theirs : false;
      if (odd) {
        setAgeAsk(true);
        return;
      }
    }

    setBusy(true);
    setFailure(null);
    setBadField(null);
    setClash(false);
    try {
      const photoPath = photo ? await uploadFile('photos', photo) : null;

      if (editing && personId) {
        const version = loadedVersion ?? node?.version ?? 1;
        const answer = await savePerson(personId, version, { ...built.fields, ...(photoPath ? { photo_path: photoPath } : noPhoto ? { photo_path: null } : {}) });
        if (answer.status === 'requested') {
          setNotice(t('details.sentForApproval'));
          setBusy(false);
          return;
        }
        // The card is saved from here on. If a number or the wedding date fails next, pressing Save again must send
        // the new version, or it would be refused as "someone else changed this".
        if (answer.version !== undefined) setLoadedVersion(answer.version);
        // Numbers never travel in a request, so they are saved only by those who may write directly.
        await saveContacts(personId, plan);
        for (const change of wedding.changes) {
          const union = tree.data?.unions.find((u) => u.id === change.id);
          await saveWeddingDate(change.id, union?.version ?? null, change.date);
        }
        await client.invalidateQueries({ queryKey: ['tree-view', treeId] });
        await client.invalidateQueries({ queryKey: ['person-card', personId] });
        refreshFamilyDates(client);
        showToast('success', t('common.saved'));
        leave();
        return;
      }

      if (!params.anchor || !params.relation) {
        // Opened without saying whose relative this is (an old or hand-typed link): say so, never fail silently.
        setFailure(t('errors.bad_input', { defaultValue: t('errors.server_error') }));
        setBusy(false);
        return;
      }
      const answer = await add.mutateAsync({
        p_anchor: params.anchor,
        p_relation: params.relation,
        p_person: built.fields,
        ...(params.union ? { p_union: params.union } : {}),
        ...(params.relation !== 'spouse' && params.linkKind ? { p_link_kind: params.linkKind } : {}),
        ...(alsoTicked.length ? { p_also_children: alsoTicked } : {}),
      });
      if (answer.status === 'requested') {
        setNotice(t('details.addRequested'));
        setBusy(false);
        return;
      }
      // Funnel steps: the tree now has one more person than it showed.
      const people = (tree.data?.nodes.length ?? 1) + 1;
      if (people >= 2) track('first_relative');
      if (people >= 5) track('five_people');
      // The person exists from here on. A failed photo or contact must not look like the whole add failed.
      try {
        if (photoPath) await savePerson(answer.person_id, 1, { photo_path: photoPath });
        await saveContacts(answer.person_id, plan);
        const newWedding = wedding.changes.find((c) => c.id === 'new');
        if (newWedding?.date && answer.union_id) await saveWeddingDate(answer.union_id, null, newWedding.date);
      } catch {
        await client.invalidateQueries({ queryKey: ['tree-view', treeId] });
        setNotice(t('details.partlySaved'));
        setBusy(false);
        return;
      }
      await client.invalidateQueries({ queryKey: ['tree-view', treeId] });
      refreshFamilyDates(client);
      // Say it worked: the form closing by itself, with nothing said, left people unsure the person was saved.
      showToast('success', t('details.added', { name: form.nameUnknown ? t('tree.nameNotKnown') : form.name.trim() }));
      backToTree();
    } catch (error) {
      if (errorCode(error) === 'version_conflict') setClash(true);
      else setFailure(errorText(error));
      setBusy(false);
    }
  }

  async function remove() {
    if (!personId) return;
    setBusy(true);
    try {
      const answer = await deletePerson(personId, loadedVersion ?? node?.version ?? 1);
      if (answer.status === 'requested') {
        setRemoving(false);
        setBusy(false);
        setNotice(t('details.sentForApproval'));
        return;
      }
      await client.invalidateQueries({ queryKey: ['tree-view', treeId] });
      await client.invalidateQueries({ queryKey: ['trees'] });
      refreshFamilyDates(client);
      // The person's own card may be underneath, and it now says "no longer in the tree". Take it away first, then
      // go to the tree: back to it when it is already open behind, in place of this screen when it is not.
      guard.release();
      if (params.from === 'card' && router.canDismiss()) router.dismiss(1);
      router.dismissTo(treeHref);
    } catch (error) {
      setRemoving(false);
      if (errorCode(error) === 'version_conflict') setClash(true);
      else setFailure(errorText(error));
      setBusy(false);
    }
  }

  if (tree.isError) {
    return (
      <Screen>
        <TopBar title={editing ? t('details.editing') : t('details.newPerson')} onBack={leave} />
        <LoadFailed message={errorText(tree.error)} onRetry={() => tree.refetch()} />
      </Screen>
    );
  }
  if (tree.data && editing && !node) {
    return (
      <Screen>
        <TopBar title={t('details.editing')} onBack={leave} />
        <LoadFailed message={t('errors.person_not_found')} />
        <SecondaryButton label={t('guide.openTree')} onPress={() => router.dismissTo(treeHref)} />
      </Screen>
    );
  }
  if (!tree.data || (editing && !node)) {
    return (
      <Screen>
        <Loading label={t('tree.loading')} />
      </Screen>
    );
  }

  // Only those who may write directly get these rows back. Anyone else's edit goes as a request, which never carries numbers.
  // Adding as a viewer, or as an editor whose changes are approved first: the request carries neither numbers nor
  // a photo, so those boxes are not offered at all (they used to be thrown away after "Add").
  const addByRequest = !editing && errorCode(anchorRights.error) === 'not_allowed';
  // Those who run the tree always write directly, so their boxes show at once instead of after the answer comes.
  const runsTree = tree.data.role === 'creator' || tree.data.role === 'co_creator';
  // A refusal means this person's edits go as a request. Any other failure (no connection, say) is only a failure
  // to load, and must not be shown as "you may not".
  const contactsRefused = editing && errorCode(stored.error) === 'not_allowed';
  const contactsFailed = editing && stored.isError && !contactsRefused;
  const contactsLoading = editing && stored.isPending;
  const contactsOpen = editing ? !stored.isError && !stored.isPending : runsTree || (!anchorRights.isPending && !addByRequest);
  const photoOpen = editing || contactsOpen;
  /** The problem with one box, written under it. */
  const problemFor = (field: BadField) =>
    failure && badField === field ? (
      <Text accessibilityRole="alert" style={styles.problem}>
        {failure}
      </Text>
    ) : null;
  const hidden =(kind: ContactKind) => stored.data?.some((c) => c.kind === kind && c.value === null);

  const anchorName = anchorNode ? (anchorNode.nameUnknown ? t('tree.nameNotKnown') : anchorNode.name) : '';
  const hasParents = editing ? tree.data.links.some((l) => l.child_id === personId) : params.relation === 'child' || params.relation === 'sibling';
  const title = editing ? (node?.nameUnknown ? t('tree.nameNotKnown') : (node?.name ?? '')) : t('details.newPerson');
  // A wedding date box for each marriage of this person, or for the one being made. Only for those who may edit.
  const mayEdit = tree.data.role === 'editor' || tree.data.role === 'co_creator' || tree.data.role === 'creator';
  const nameOf = (id: string | null) => {
    const n = tree.data?.nodes.find((x) => x.id === id);
    return n ? (n.nameUnknown ? t('tree.nameNotKnown') : n.name) : '';
  };
  const weddingBoxes: { id: string; label: string }[] = !mayEdit
    ? []
    : editing
      ? tree.data.unions
          .filter((u) => u.kind === 'marriage' && u.partner2_id && (u.partner1_id === personId || u.partner2_id === personId))
          .map((u) => ({ id: u.id, label: t('details.weddingWith', { name: nameOf(u.partner1_id === personId ? u.partner2_id : u.partner1_id) }) }))
      : params.relation === 'spouse'
        ? [{ id: 'new', label: t('details.weddingDate') }]
        : [];
  const alsoPeople =
    !editing && params.relation === 'parent' && params.anchor
      ? alsoChildCandidates(tree.data.nodes, tree.data.links, params.anchor).map((n) => ({ id: n.id, name: n.nameUnknown ? t('tree.nameNotKnown') : n.name }))
      : [];
  // Ticks chosen on the add screen come along; otherwise everyone offered starts ticked.
  const untickedNow = unticked ?? (params.also !== undefined ? alsoPeople.map((p) => p.id).filter((id) => !params.also!.split(',').includes(id)) : []);
  const alsoTicked = alsoPeople.map((p) => p.id).filter((id) => !untickedNow.includes(id));
  const onlyCard = editing && tree.data.nodes.length <= 1;
  // Someone who tapped Mother is told they are adding a mother, not a parent: the word they pressed is the word
  // they should read back. This is not a guess — the quick-add buttons and the guide say which one it is.
  const relationWord = params.relation === 'parent' && params.gender ? (params.gender === 'female' ? 'mother' : 'father') : params.relation;
  const subtitle = editing ? t('details.editing') : params.relation ? t(`details.relationOf.${relationWord}`, { name: anchorName }) : undefined;

  return (
    <Screen>
      <ScrollView ref={scroller} contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <TopBar title={title} subtitle={subtitle} onBack={() => guard.back(leave)} />
        <ConfirmDialog
          visible={guard.asking}
          title={t('details.leaveTitle')}
          message={t('details.leaveText')}
          confirmLabel={t('details.leaveYes')}
          danger
          onConfirm={guard.leave}
          onCancel={guard.stay}
        />

        <View style={styles.nameRow} onLayout={mark('name')}>
          {photoOpen ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t('profile.addPhoto')} onPress={choosePhoto}>
              {photo ? (
                <Image source={{ uri: photo.uri }} style={styles.photo} accessibilityIgnoresInvertColors />
              ) : (
                <Avatar personId={personId ?? 'new'} size={76} photoUrl={noPhoto ? null : node?.photoUrl} />
              )}
              <View style={styles.photoPlus}>
                <PlusIcon color={colors.white} size={14} width={3} />
              </View>
            </Pressable>
          ) : null}
          <View style={styles.nameField}>
            <Field
              label={t('details.name')}
              value={form.name}
              onChangeText={(v) => change('name', v)}
              placeholder={t('details.namePlaceholder')}
              // The longest name the tree keeps. The box stops there, so nobody types more and is refused on Save.
              maxLength={200}
              editable={!form.nameUnknown}
              invalid={badField === 'name'}
              style={styles.nameInput}
              accessory={form.nameUnknown ? undefined : <VoiceButton voice={nameVoice} />}
            />
          </View>
        </View>
        {problemFor('name')}
        {addByRequest || contactsRefused ? <Text style={styles.approvalNote}>{t(editing ? 'details.approvalEditNote' : 'details.approvalAddNote')}</Text> : null}
        {photo || (node?.photoUrl && !noPhoto) ? (
          <TextButton
            label={t('profile.removePhoto')}
            danger
            onPress={() => {
              touch();
              // A photo only just picked is simply dropped; a saved one goes on Save.
              if (photo) setPhoto(null);
              else setNoPhoto(true);
            }}
          />
        ) : null}
        {!editing && contactsOpen && canPickContact() ? (
          <Pressable accessibilityRole="button" onPress={() => void fillFromContacts()} style={styles.fromContacts}>
            <ContactsIcon color={colors.logoPurple} size={20} />
            <Text style={styles.fromContactsText}>{t('phoneField.fromContacts')}</Text>
          </Pressable>
        ) : null}
        <Checkbox label={t('details.nameUnknown')} on={form.nameUnknown} onChange={(on) => change('nameUnknown', on)} />

        <Label>{t('details.gender')}</Label>
        <Pills
          value={form.gender}
          onChange={(v) => change('gender', v)}
          options={[
            { value: 'male', label: t('details.male') },
            { value: 'female', label: t('details.female') },
            { value: 'other', label: t('details.other') },
            { value: 'unknown', label: t('details.notKnown') },
          ]}
        />

        <Label>{t('details.livingLabel')}</Label>
        <Pills
          value={form.living}
          onChange={(v) => change('living', v)}
          options={[
            { value: 'living', label: t('details.living') },
            { value: 'deceased', label: t('details.passedAway') },
            { value: 'unknown', label: t('details.notKnown') },
          ]}
        />

        <View style={styles.pair} onLayout={mark('born')}>
          <View style={styles.half}>
            <Field
              label={t('details.born')}
              value={form.born}
              onChangeText={(v) => change('born', v)}
              placeholder={t('details.bornPlaceholder')}
              keyboardType="numbers-and-punctuation"
              invalid={badField === 'born'}
              accessory={<DatePickButton label={t('details.pickBorn')} value={form.born} max={todayText()} onChange={(v) => change('born', v)} />}
            />
          </View>
          {hasParents ? (
            <View style={styles.half}>
              <Label>{t('details.childNumber')}</Label>
              <Card style={styles.stepper}>
                <StepButton label="-" accessibility={t('details.earlier')} onPress={() => change('birthOrder', form.birthOrder && form.birthOrder > 1 ? form.birthOrder - 1 : null)} />
                <Text style={styles.stepValue}>{form.birthOrder ?? t('details.notSet')}</Text>
                <StepButton label="+" accessibility={t('details.later')} onPress={() => change('birthOrder', (form.birthOrder ?? 0) + 1)} />
              </Card>
            </View>
          ) : null}
        </View>
        {problemFor('born')}

        {weddingBoxes.length === 0 ? null : (
        <View style={styles.group} onLayout={mark('wedding')}>
        {weddingBoxes.map((box) => (
          <DateField
            key={box.id}
            label={box.label}
            value={weddings[box.id] ?? ''}
            onChange={(v) => {
              setWeddings((now) => ({ ...now, [box.id]: v }));
              setFailure(null);
              if (badField === 'wedding') setBadField(null);
            }}
            max={todayText()}
            optional
            invalid={badField === 'wedding'}
          />
        ))}
        {problemFor('wedding')}
        </View>
        )}

        {contactsLoading ? <Text style={styles.approvalNote}>{t('details.contactsLoading')}</Text> : null}
        {contactsFailed ? <LoadFailed message={errorText(stored.error)} onRetry={() => void stored.refetch()} /> : null}
        {contactsOpen ? (
          <View style={styles.group} onLayout={mark('mobile')}>
            <PhoneField
              label={t('details.mobile')}
              value={contacts.mobile}
              onChangeText={(v) => changeContact('mobile', v)}
              placeholder={hidden('mobile') ? t('details.contactHidden') : t('details.mobilePlaceholder')}
              invalid={badField === 'mobile'}
              onPickContact={editing ? undefined : (picked) => applyPicked(picked, null)}
            />
            {problemFor('mobile')}
            {contacts.mobile.trim() ? (
              <Checkbox label={t('details.sameAsMobile')} on={sameWhatsapp} onChange={setWhatsappSame} />
            ) : null}
          </View>
        ) : null}

        {more ? (
          <>
            {contactsOpen ? (
              <>
                {sameWhatsapp ? null : (
                  <View style={styles.group} onLayout={mark('whatsapp')}>
                    <PhoneField
                      label={t('card.whatsapp')}
                      value={contacts.whatsapp}
                      onChangeText={(v) => changeContact('whatsapp', v)}
                      placeholder={hidden('whatsapp') ? t('details.contactHidden') : t('details.mobilePlaceholder')}
                      invalid={badField === 'whatsapp'}
                    />
                    {problemFor('whatsapp')}
                  </View>
                )}
                <View style={styles.group} onLayout={mark('email')}>
                <Field
                  label={t('card.email')}
                  value={contacts.email}
                  invalid={badField === 'email'}
                  onChangeText={(v) => changeContact('email', v)}
                  placeholder={hidden('email') ? t('details.contactHidden') : undefined}
                  keyboardType="email-address"
                  autoCapitalize="none"
                />
                {problemFor('email')}
                </View>
              </>
            ) : null}
            <Field label={t('details.birthPlace')} value={form.birthPlace} onChangeText={(v) => change('birthPlace', v)} />
            {form.living === 'deceased' ? (
              <>
                <View style={styles.group} onLayout={mark('died')}>
                <Field
                  label={t('details.died')}
                  value={form.died}
                  onChangeText={(v) => change('died', v)}
                  placeholder={t('details.bornPlaceholder')}
                  keyboardType="numbers-and-punctuation"
                  invalid={badField === 'died'}
                  accessory={<DatePickButton label={t('details.pickDied')} value={form.died} max={todayText()} onChange={(v) => change('died', v)} />}
                />
                {problemFor('died')}
                </View>
                <Field label={t('details.deathPlace')} value={form.deathPlace} onChangeText={(v) => change('deathPlace', v)} />
              </>
            ) : null}
            <Field label={t('details.notes')} value={form.notes} onChangeText={(v) => change('notes', v)} multiline style={styles.notes} />
          </>
        ) : (
          <Pressable accessibilityRole="button" onPress={() => setMore(true)} style={styles.moreLink}>
            <Text style={styles.moreText}>{t('details.more')}</Text>
          </Pressable>
        )}

        {clash ? (
          <Card style={styles.clash}>
            <ErrorText>{t('errors.version_conflict')}</ErrorText>
            <SmallButton label={t('details.loadLatest')} onPress={loadLatest} />
          </Card>
        ) : null}
        <AlsoParentOf
          people={alsoPeople}
          ticked={alsoTicked}
          onChange={(ids) => setUnticked(alsoPeople.map((p) => p.id).filter((id) => !ids.includes(id)))}
        />

        {/* A problem that belongs to one box is already written under that box. */}
        {failure && !badField ? <ErrorText>{failure}</ErrorText> : null}
        {notice ? (
          <Card style={styles.clash}>
            <Text style={styles.noticeText}>{notice}</Text>
            <SmallButton label={t('common.done')} onPress={() => (editing ? leave() : backToTree())} />
          </Card>
        ) : null}

        {editing ? <TextButton label={t('details.remove')} onPress={() => setRemoving(true)} danger /> : null}
      </ScrollView>

      <PrimaryButton label={editing ? t('common.save') : t('details.addToTree')} onPress={save} disabled={busy || !!notice || contactsLoading} />

      <ConfirmDialog
        visible={ageAsk}
        title={t('details.agesTitle')}
        message={t(params.relation === 'parent' ? 'details.agesParent' : 'details.agesChild', { name: anchorName })}
        confirmLabel={t('details.agesSave')}
        onCancel={() => setAgeAsk(false)}
        onConfirm={() => {
          agesChecked.current = true;
          setAgeAsk(false);
          void save();
        }}
      />
      {/* The only person in the tree: taking them away leaves an empty tree, which is a tree to delete, not a card. */}
      <ConfirmDialog
        visible={removing && onlyCard}
        title={t('details.onlyCardTitle')}
        message={t('details.onlyCardHelp')}
        confirmLabel={t('details.onlyCardOk')}
        onConfirm={() => setRemoving(false)}
        onCancel={() => setRemoving(false)}
      />
      <ConfirmDialog
        visible={removing && !onlyCard}
        title={t('details.removeTitle', { name: title })}
        // Their own card: said plainly, because without it the tree no longer knows where they stand.
        message={personId && personId === tree.data?.viewer_person_id ? t('details.removeMeHelp') : t('details.removeHelp')}
        confirmLabel={t('details.removeConfirm')}
        danger
        busy={busy}
        onConfirm={remove}
        onCancel={() => setRemoving(false)}
      />
    </Screen>
  );
}

function StepButton({ label, accessibility, onPress }: { label: string; accessibility: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibility} onPress={onPress} style={styles.stepButton}>
      <Text style={styles.stepButtonText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  scroll: { gap: 10, paddingBottom: 12 },
  nameRow: { flexDirection: 'row', gap: 12, alignItems: 'flex-end' },
  nameField: { flex: 1, minWidth: 0 },
  nameInput: { borderWidth: 2, borderColor: colors.logoPurple },
  fromContacts: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start' },
  fromContactsText: { color: colors.logoPurple, fontFamily: fonts.bold, fontSize: 15 },
  photo: { width: 76, height: 76, borderRadius: 38 },
  photoPlus: {
    position: 'absolute',
    end: -2,
    bottom: -2,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.logoIndigo,
    borderWidth: 2,
    borderColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pair: { flexDirection: 'row', gap: 10 },
  half: { flex: 1, gap: 6, minWidth: 0 },
  stepper: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 3, paddingHorizontal: 4, minHeight: 52 },
  stepValue: { color: colors.text, fontFamily: fonts.extrabold, fontSize: 14, textAlign: 'center', flexShrink: 1 },
  stepButton: { width: minTapSize, height: minTapSize, borderRadius: minTapSize / 2, backgroundColor: colors.tint, alignItems: 'center', justifyContent: 'center' },
  stepButtonText: { color: colors.text, fontFamily: fonts.extrabold, fontSize: 18 },
  moreLink: { minHeight: minTapSize, justifyContent: 'center' },
  moreText: { color: colors.relation, fontFamily: fonts.extrabold, fontSize: 14, textDecorationLine: 'underline' },
  notes: { minHeight: 90, paddingTop: 12, textAlignVertical: 'top' },
  group: { gap: 10 },
  problem: { color: colors.alert, fontFamily: fonts.bold, fontSize: 14, lineHeight: 20 },
  approvalNote: { color: colors.muted, fontFamily: fonts.semibold, fontSize: 14, lineHeight: 20 },
  clash: { gap: 10, alignItems: 'flex-start' },
  noticeText: { color: colors.text, fontFamily: fonts.semibold, fontSize: 14, lineHeight: 20 },
});
