import { forwardRef, useRef, type Ref, useImperativeHandle, useState } from 'react';
import {
  Alert,
  Platform,
  ScrollView,
  StyleSheet,
  type ScrollViewInstance,
  type TextInputInstance,
} from 'react-native';
import { TrueSheet, type TrueSheetProps } from '@lodev09/react-native-true-sheet';

import { DARK, GAP, HAS_SCROLL_EDGE_EFFECTS, SPACING } from '../../utils';
import { Input } from '../Input';
import { Button } from '../Button';
import { Header } from '../Header';

interface PromptSheetProps extends TrueSheetProps {}

export const PromptSheet = forwardRef((props: PromptSheetProps, ref: Ref<TrueSheet>) => {
  const sheetRef = useRef<TrueSheet>(null);
  const scrollViewRef = useRef<ScrollViewInstance>(null);
  const input1Ref = useRef<TextInputInstance>(null);
  const input2Ref = useRef<TextInputInstance>(null);
  const input3Ref = useRef<TextInputInstance>(null);
  const input4Ref = useRef<TextInputInstance>(null);
  const input5Ref = useRef<TextInputInstance>(null);
  const input6Ref = useRef<TextInputInstance>(null);
  const input7Ref = useRef<TextInputInstance>(null);
  const input8Ref = useRef<TextInputInstance>(null);
  const input9Ref = useRef<TextInputInstance>(null);
  const input10Ref = useRef<TextInputInstance>(null);
  const textAreaRef = useRef<TextInputInstance>(null);

  // Unsaved changes lock the sheet; a blocked dismiss asks before discarding
  const [isDirty, setIsDirty] = useState(false);
  const markDirty = () => setIsDirty(true);

  const handleDismiss = () => {
    setIsDirty(false);
    console.log('Sheet prompt dismissed!');
  };

  const handleDismissAttempt = () => {
    console.log('Dismiss attempted with unsaved changes');
    if (Platform.OS === 'web') {
      // eslint-disable-next-line no-alert
      if (window.confirm('Discard changes?')) sheetRef.current?.dismiss();
      return;
    }

    Alert.alert('Discard changes?', 'Your input will be lost.', [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: () => sheetRef.current?.dismiss() },
    ]);
  };

  const handleDismissPress = async () => {
    await sheetRef.current?.dismiss();
    console.log('Sheet prompt dismiss asynced');
  };

  const handleSubmitPress = async () => {
    await sheetRef.current?.dismiss();
  };

  useImperativeHandle<TrueSheet | null, TrueSheet | null>(ref, () => sheetRef.current);

  return (
    <TrueSheet
      ref={sheetRef}
      name="prompt-sheet"
      detents={[0.75, 1]}
      style={styles.sheet}
      scrollableRef={scrollViewRef}
      scrollableOptions={{
        keyboardScrollOffset: SPACING,
        topScrollEdgeEffect: 'soft',
        bottomScrollEdgeEffect: 'soft',
      }}
      backgroundBlur="dark"
      backgroundColor={DARK}
      dismissible={!isDirty}
      onDismissAttempt={handleDismissAttempt}
      onDidDismiss={handleDismiss}
      onDidPresent={(e) => {
        console.log(
          `Sheet prompt presented at index: ${e.nativeEvent.index}, position: ${e.nativeEvent.position}`
        );
      }}
      onDetentChange={(e) =>
        console.log(
          `Detent changed to index:`,
          e.nativeEvent.index,
          'position:',
          e.nativeEvent.position
        )
      }
      onBackPress={() => {
        console.log('Back button pressed!');
      }}
      header={<Header />}
      footer={
        <>
          <Button style={styles.button} text="Dismiss" onPress={handleDismissPress} />
          <Button style={styles.button} text="Submit" onPress={handleSubmitPress} />
        </>
      }
      footerStyle={styles.footer}
      footerOptions={{ position: 'absolute', avoidKeyboard: false }}
      {...props}
    >
      <ScrollView
        ref={scrollViewRef}
        nestedScrollEnabled
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.content}
      >
        <Input
          ref={input1Ref}
          placeholder="First name"
          onChangeText={markDirty}
          submitBehavior="submit"
          returnKeyType="next"
          onSubmitEditing={() => input2Ref.current?.focus()}
        />
        <Input
          ref={input2Ref}
          placeholder="Last name"
          onChangeText={markDirty}
          submitBehavior="submit"
          returnKeyType="next"
          onSubmitEditing={() => input3Ref.current?.focus()}
        />
        <Input
          ref={input3Ref}
          placeholder="Email"
          keyboardType="email-address"
          onChangeText={markDirty}
          submitBehavior="submit"
          returnKeyType="next"
          onSubmitEditing={() => input4Ref.current?.focus()}
        />
        <Input
          ref={input4Ref}
          placeholder="Phone"
          keyboardType="phone-pad"
          onChangeText={markDirty}
          submitBehavior="submit"
          returnKeyType="next"
          onSubmitEditing={() => input5Ref.current?.focus()}
        />
        <Input
          ref={input5Ref}
          placeholder="Address"
          onChangeText={markDirty}
          submitBehavior="submit"
          returnKeyType="next"
          onSubmitEditing={() => input6Ref.current?.focus()}
        />
        <Input
          ref={input6Ref}
          placeholder="City"
          onChangeText={markDirty}
          submitBehavior="submit"
          returnKeyType="next"
          onSubmitEditing={() => input7Ref.current?.focus()}
        />
        <Input
          ref={input7Ref}
          placeholder="State"
          onChangeText={markDirty}
          submitBehavior="submit"
          returnKeyType="next"
          onSubmitEditing={() => input8Ref.current?.focus()}
        />
        <Input
          ref={input8Ref}
          placeholder="Zip code"
          keyboardType="number-pad"
          onChangeText={markDirty}
          submitBehavior="submit"
          returnKeyType="next"
          onSubmitEditing={() => input9Ref.current?.focus()}
        />
        <Input
          ref={input9Ref}
          placeholder="Country"
          onChangeText={markDirty}
          submitBehavior="submit"
          returnKeyType="next"
          onSubmitEditing={() => input10Ref.current?.focus()}
        />
        <Input
          ref={input10Ref}
          placeholder="Contact"
          onChangeText={markDirty}
          submitBehavior="submit"
          returnKeyType="next"
          onSubmitEditing={() => textAreaRef.current?.focus()}
        />
        <Input ref={textAreaRef} placeholder="Message..." onChangeText={markDirty} multiline />
      </ScrollView>
    </TrueSheet>
  );
});

const styles = StyleSheet.create({
  sheet: {
    flex: 1,
  },
  // The footer and safe-area insets are applied natively (contentInsetAdjustment)
  content: {
    padding: SPACING,
    gap: GAP,
  },
  // Transparent where the scroll edge effect shows through
  footer: {
    backgroundColor: HAS_SCROLL_EDGE_EFFECTS ? undefined : DARK,
    flexDirection: 'row',
    padding: SPACING,
    gap: GAP,
  },
  button: {
    flex: 1,
  },
});

PromptSheet.displayName = 'PromptSheet';
