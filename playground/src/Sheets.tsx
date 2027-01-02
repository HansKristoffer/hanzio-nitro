import { getDevice } from '@hanskristoffer/nitro-device';
import { Pressable } from '@hanskristoffer/nitro-kit';
import {
  CollapsingHeader,
  CollapsingHeaderHeading,
  useCollapsingHeader,
} from '@hanskristoffer/nitro-kit/collapsing-header';
import { Sheet } from '@hanskristoffer/nitro-kit/sheet';
import {
  ModalScreen,
  type HanzioModalScreen,
  type ModalScreenProps,
} from '@hanskristoffer/nitro-ui';
import { ScrollView, Text, View } from '@nucss/nitro-ui';
import { isLiquidGlassSupported } from 'nitro-ui-glass';
import { useSafeAreaInsets, ViewControllerContext, type ViewController } from 'nitro-ui-renderer';
import { useCallback, useState, type ComponentType, type RefAttributes } from 'react';
import { Button, Hint, Page, Panel, Toggle } from './Layout';

function Rows({ long }: { long: boolean }) {
  return (
    <View className="flex flex-col gap-2 px-5 py-3">
      {Array.from({ length: long ? 30 : 2 }, (_, index) => (
        <View className="rounded-2xl bg-paper p-4" key={index}>
          <Text className="text-base font-medium text-ink">{`Row ${index + 1}`}</Text>
        </View>
      ))}
      <Hint>End of sheet</Hint>
    </View>
  );
}

const Host: ComponentType<ModalScreenProps & RefAttributes<HanzioModalScreen>> = ModalScreen;

function IOSSheet({ long, close }: { long: boolean; close: () => void }) {
  const [controller, setController] = useState<ViewController>();
  const [size, setSize] = useState({ width: 0, height: 0 });
  // Keep the hidden host out of the parent layout while UIKit resizes the sheet.
  const attach = useCallback((host: HanzioModalScreen | null) => {
    if (!host) return;
    const sheet = host.viewController;
    setController(sheet);
    const { width, height } = sheet.view.getFrame();
    setSize({ width, height });
    return sheet.addOnSizeChangedListener(setSize).remove;
  }, []);
  return (
    <Host
      ref={attach}
      presentation="pageSheet"
      detents={[0.45, 1]}
      showGrabber
      onDismiss={close}
      layout={{ position: 'absolute', top: 0, left: 0, ...size }}
      backgroundColor={isLiquidGlassSupported ? undefined : '#ffffff'}
    >
      {controller && (
        <ViewControllerContext.Provider value={controller}>
          <IOSContent long={long} close={close} />
        </ViewControllerContext.Provider>
      )}
    </Host>
  );
}

function IOSContent({ long, close }: { long: boolean; close: () => void }) {
  const safe = useSafeAreaInsets();
  return (
    <View
      className="flex h-full w-full flex-col bg-white/70 pt-6"
      layout={{ paddingBottom: safe.bottom + 12 }}
    >
      <ScrollView className="min-h-0 flex-1" contentInsetAdjustmentBehavior="never">
        <Rows long={long} />
      </ScrollView>
      <View className="shrink-0 px-5 pt-2">
        <Button label="Done" onPress={close} />
      </View>
    </View>
  );
}

function PhotoSheet({ long, close }: { long: boolean; close: () => void }) {
  const header = useCollapsingHeader();
  return (
    <Sheet
      open
      onClose={close}
      showGrabber={false}
      onScroll={header.onScroll}
      accessibilityLabel="Photo sheet"
      className="bg-white"
      backdropClassName="bg-black/40"
    >
      <CollapsingHeader
        controller={header}
        height={240}
        className="bg-accent"
        media={
          <View className="h-full w-full">
            <View className="absolute -right-8 -top-10 h-56 w-56 rounded-full bg-[#a34339]" />
            <View className="absolute left-16 top-28 h-20 w-20 rounded-full bg-wash" />
          </View>
        }
        actions={
          <Pressable
            pressScale
            accessibilityLabel="Close"
            onPress={close}
            className="absolute left-4 top-4 flex size-11 items-center justify-center rounded-full bg-white"
          >
            <Text className="text-xl text-ink">×</Text>
          </Pressable>
        }
        collapsedBackground={
          <View
            className="h-full"
            style={{
              background: {
                type: 'linear-gradient',
                colors: [0x00000000, 0x00000080, 0x000000cc],
                locations: [0, 0.5, 1],
                start: { x: 0, y: 0 },
                end: { x: 0, y: 1 },
              },
            }}
          />
        }
        collapsedContent={
          <View className="flex flex-col px-5 pb-3 pt-16">
            <Text className="text-lg font-semibold text-white">Two circles</Text>
          </View>
        }
      >
        <CollapsingHeaderHeading className="px-5 pt-4">
          <Text className="text-3xl font-bold text-ink">Two circles</Text>
        </CollapsingHeaderHeading>
        <Rows long={long} />
      </CollapsingHeader>
    </Sheet>
  );
}

export function Sheets() {
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState<'kit' | 'photo' | 'ios'>();
  const close = () => setOpen(undefined);
  const ios = getDevice().getPlatform() === 'ios';
  return (
    <View className="relative flex h-full w-full flex-col">
      <Page>
        <Panel>
          <Toggle label="Show 30 rows" value={long} onChange={setLong} />
          <Hint>Scroll to the end, then return to the first row and drag down to dismiss.</Hint>
          <Button label="Open gesture sheet" onPress={() => setOpen('kit')} />
          <Button label="Open photo sheet" onPress={() => setOpen('photo')} />
          {ios && <Button label="Open UIKit sheet" onPress={() => setOpen('ios')} />}
        </Panel>
      </Page>
      <Sheet
        open={open === 'kit'}
        onClose={close}
        accessibilityLabel="Gesture sheet"
        className="bg-white"
        backdropClassName="bg-black/40"
        grabberClassName="bg-subtle"
        renderFooter={(dismiss) => (
          <View className="px-5 pt-2">
            <Button label="Done" onPress={dismiss} />
          </View>
        )}
      >
        <Rows long={long} />
      </Sheet>
      {open === 'photo' && <PhotoSheet long={long} close={close} />}
      {open === 'ios' && <IOSSheet long={long} close={close} />}
    </View>
  );
}
