import { Pressable } from '@hanskristoffer/nitro-kit';
import { BlurDrawer, TextFieldView, useBlurDrawer, type BlurDrawerRef } from '@hanskristoffer/nitro-ui';
import { ScrollView, Text, View } from '@nucss/nitro-ui';
import { useSafeAreaInsets } from 'nitro-ui-renderer';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, Hint, Page, Panel, Toggle } from './Layout';

const notebooks = [
  'Field notes', 'Recipes', 'Reading list', 'Travel plans', 'Tiny projects', 'Radio picks',
  'Garden', 'Photo walks', 'Sketches', 'Book club', 'Weekend trips', 'Wish list',
  'Packing lists', 'Concerts', 'Film diary', 'Postcards', 'Bike routes', 'Archive',
] as const;

function Menu({ selected, select }: { selected: string; select: (name: string) => void }) {
  const { close } = useBlurDrawer();
  const safe = useSafeAreaInsets();
  return (
    <ScrollView
      className="h-full w-full"
      contentInsetAdjustmentBehavior="never"
      showsVerticalScrollIndicator={false}
    >
      <View
        className="flex flex-col gap-1 px-5"
        layout={{ paddingTop: safe.top + 24, paddingBottom: safe.bottom + 100 }}
      >
        <Text className="mb-4 text-3xl font-bold text-ink">Notebooks</Text>
        {notebooks.map((name) => (
          <Pressable
            key={name}
            accessibilityLabel={name}
            className={name === selected ? 'rounded-2xl bg-white px-4 py-3' : 'px-4 py-3'}
            onPress={() => {
              select(name);
              close();
            }}
          >
            <Text className={name === selected ? 'text-lg font-bold text-accent' : 'text-lg font-medium text-ink'}>
              {name}
            </Text>
          </Pressable>
        ))}
      </View>
    </ScrollView>
  );
}

function Footer() {
  const { close } = useBlurDrawer();
  const safe = useSafeAreaInsets();
  return (
    <View
      className="absolute bottom-0 left-0 right-0 px-5 pt-10"
      layout={{ paddingBottom: safe.bottom + 16 }}
      style={{
        background: {
          type: 'linear-gradient',
          colors: ['#f1f3f800', '#f1f3f8', '#f1f3f8'],
          locations: [0, 0.4, 1],
        },
      }}
    >
      <Button label="Close menu" onPress={close} />
    </View>
  );
}

const NotebookContext = createContext<{
  selected: string;
  right: boolean;
  setRight: (value: boolean) => void;
} | null>(null);

export function Drawer() {
  const { selected, right, setRight } = useContext(NotebookContext)!;
  const { open } = useBlurDrawer();
  const [draft, setDraft] = useState('');
  return (
    <Page>
      <View className="flex flex-col gap-3 rounded-3xl bg-ink p-5">
        <Text className="text-sm font-bold text-wash">NOTEBOOK</Text>
        <Text className="text-3xl font-bold text-white">{selected}</Text>
        <Button label="Open notebooks" onPress={open} />
      </View>
      <Panel>
        <Toggle label="Open from the right" value={right} onChange={setRight} />
        <Hint>{`Swipe ${right ? 'left' : 'right'} to open. Drag back or tap outside to close.`}</Hint>
      </Panel>
      <Panel>
        <Text className="text-lg font-semibold text-ink">Quick note</Text>
        <View className="rounded-2xl bg-paper px-3">
          <TextFieldView
            accessibilityLabel="Quick note"
            value={draft}
            onChangeText={setDraft}
            placeholder="Write something…"
            placeholderColor="#586581"
            textColor="#162243"
            layout={{ width: '100%' }}
          />
        </View>
        <Hint>Try opening the menu while the keyboard is up. Your draft stays here.</Hint>
      </Panel>
    </Page>
  );
}

// The stack owns the native header, so it belongs inside the blurred content.
export function DrawerLayout({ active, children }: { active: boolean; children: ReactNode }) {
  const [selected, select] = useState<string>(notebooks[0]);
  const [right, setRight] = useState(false);
  const drawer = useRef<BlurDrawerRef>(null);
  const safe = useSafeAreaInsets();
  useEffect(() => {
    if (!active) drawer.current?.close();
  }, [active]);
  return (
    <BlurDrawer
      ref={drawer}
      side={right ? 'right' : 'left'}
      tint="light"
      gestureEnabled={active}
      drawer={active && <Menu selected={selected} select={select} />}
      footer={active && <Footer />}
      bottomFade={safe.bottom + 100}
    >
      <NotebookContext.Provider value={{ selected, right, setRight }}>
        {children}
      </NotebookContext.Provider>
    </BlurDrawer>
  );
}
