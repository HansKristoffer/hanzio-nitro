import { Pressable } from '@hanskristoffer/nitro-kit';
import {
  BarChartView,
  SegmentedControlView,
  SliderView,
  TextFieldView,
} from '@hanskristoffer/nitro-ui';
import { Text, View } from '@nucss/nitro-ui';
import { isLiquidGlassSupported, LiquidGlassView } from 'nitro-ui-glass';
import { useState } from 'react';
import { accent, Button, Hint, Page, Panel, Toggle } from './Layout';

export function Glass() {
  const [solid, setSolid] = useState(false);
  const [taps, setTaps] = useState(0);
  const glass = isLiquidGlassSupported && !solid;
  return (
    <Page>
      <View className="relative flex h-60 items-center justify-center overflow-hidden rounded-3xl bg-ink">
        <View className="absolute -left-6 -top-8 h-56 w-56 rounded-full bg-accent" />
        <View className="absolute -bottom-12 right-0 h-48 w-48 rounded-full bg-[#a34339]" />
        <Pressable
          accessibilityLabel="Test material"
          onPress={() => setTaps((n) => n + 1)}
          pressScale={!glass}
          className="relative flex h-14 w-52 items-center justify-center rounded-full"
        >
          {glass ? (
            <LiquidGlassView
              interactive
              colorScheme="dark"
              style={{ cornerRadius: 28 }}
              layout={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' }}
            />
          ) : (
            <View className="absolute inset-0 rounded-full bg-accent" />
          )}
          <Text className="relative text-base font-semibold text-white">
            {taps ? `Pressed × ${taps}` : 'Press me'}
          </Text>
        </Pressable>
      </View>
      <Panel>
        {isLiquidGlassSupported ? (
          <Toggle label="Force solid fallback" value={solid} onChange={setSolid} />
        ) : (
          <Hint>
            This device uses the solid fallback. Liquid Glass requires a supported iOS 26 or newer
            device.
          </Hint>
        )}
        <Hint>
          {glass
            ? 'Hold the button to inspect the interactive glass.'
            : 'Press the button to test scale feedback.'}
        </Hint>
      </Panel>
    </Page>
  );
}

export function Inputs() {
  const [name, setName] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [size, setSize] = useState(24);
  return (
    <Page>
      <Panel>
        <Text className="text-sm font-semibold text-subtle">Preview</Text>
        <Text className="font-bold text-ink" layout={{ width: '100%' }} fontSize={size}>
          {name || 'Hello, Hanzio'}
        </Text>
      </Panel>
      <Panel>
        <View className="rounded-2xl bg-paper px-3">
          <TextFieldView
            accessibilityLabel="Preview text"
            value={name}
            onChangeText={setName}
            placeholder="Type a headline"
            placeholderColor="#586581"
            textColor="#162243"
            clearButtonMode="whileEditing"
            maxLength={60}
            returnKey="done"
            layout={{ width: '100%' }}
          />
        </View>
        <Toggle label="Enable slider" value={enabled} onChange={setEnabled} />
        <Hint>{`Text size · ${size} pt`}</Hint>
        <SliderView
          accessibilityLabel="Text size"
          layout={{ width: '100%' }}
          value={size}
          minimumValue={14}
          maximumValue={48}
          step={1}
          minimumTrackTintColor={accent}
          disabled={!enabled}
          onValueChange={setSize}
        />
      </Panel>
    </Page>
  );
}

const values = [32, 54, 43, 76, 63, 88, 52];
const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export function Charts() {
  const [index, setIndex] = useState(-1);
  const [mode, setMode] = useState(0);
  const data = {
    maxValue: 100,
    sections: 4,
    buckets: values.map((value) => ({
      segments:
        mode === 0
          ? [{ value, color: accent }]
          : [
              { value: Math.round(value * 0.6), color: accent },
              { value: value - Math.round(value * 0.6), color: '#91a5ff' },
            ],
    })),
  };
  return (
    <Page>
      <Panel>
        <SegmentedControlView
          labels={['Single', 'Stacked']}
          selectedIndex={mode}
          onSelectionChange={setMode}
          layout={{ height: 38, width: '100%' }}
        />
        <Text className="text-2xl font-bold text-ink">
          {values[index] === undefined ? 'This week' : `${days[index]} · ${values[index]}`}
        </Text>
        <BarChartView
          dataJson={JSON.stringify(data)}
          layout={{ height: 220, width: '100%' }}
          selectedIndex={index}
          onSelectIndex={setIndex}
          gridColor="#dce1ed"
          ruleColor={accent}
        />
        <Hint>Tap a bar or drag across the week to inspect each value.</Hint>
      </Panel>
    </Page>
  );
}

export function Gestures() {
  const [scale, setScale] = useState(true);
  const [counts, setCounts] = useState({ taps: 0, holds: 0 });
  return (
    <Page>
      <Pressable
        pressScale={scale}
        accessibilityLabel="Gesture test area"
        onPress={() => setCounts((c) => ({ ...c, taps: c.taps + 1 }))}
        onLongPress={() => setCounts((c) => ({ ...c, holds: c.holds + 1 }))}
        className="flex h-56 flex-col items-center justify-center gap-3 rounded-3xl bg-accent"
      >
        <Text className="text-2xl font-bold text-white">Tap or hold</Text>
        <Text className="text-base text-white">{`${counts.taps} taps   ·   ${counts.holds} holds`}</Text>
      </Pressable>
      <Panel>
        <Toggle label="Scale on press" value={scale} onChange={setScale} />
        <Button label="Reset counters" onPress={() => setCounts({ taps: 0, holds: 0 })} />
      </Panel>
    </Page>
  );
}
