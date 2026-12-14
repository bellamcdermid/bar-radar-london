// Bridge to the native Apple map (ios/App/App/NativeMap.swift). The map is a
// real MKMapView behind the web page; the page goes transparent over it.
import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";

export type NativePin = { id: string; name: string; lat: number; lng: number; label?: string | null; locked?: boolean };
type Rect = { x: number; y: number; width: number; height: number };

interface NativeMapPlugin {
  show(opts: { lat: number; lng: number; meters?: number }): Promise<void>;
  hide(): Promise<void>;
  setPins(opts: { pins: NativePin[] }): Promise<void>;
  setCenter(opts: { lat: number; lng: number }): Promise<void>;
  getCenter(): Promise<{ lat: number; lng: number }>;
  setInteractiveRects(opts: { rects: Rect[] }): Promise<void>;
  setBottomInset(opts: { bottom: number }): Promise<void>;
  /** Asks for location permission natively (once) and returns the position. */
  locate(): Promise<{ lat: number; lng: number }>;
  /** Native Sign in with Apple. Pass a random nonce; give Supabase the same raw nonce. */
  signInWithApple(opts: { nonce: string }): Promise<{ identityToken: string; fullName: string }>;
  /** Pubs and bars from Apple's place search. IDs are prefixed "apple:". */
  searchPubs(opts: { lat: number; lng: number; radius?: number; query?: string }): Promise<{
    pubs: { place_id: string; name: string; address: string; lat: number; lng: number }[];
  }>;
  addListener(event: "pinTap", fn: (e: { id: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: "regionChange", fn: (e: { lat: number; lng: number }) => void): Promise<PluginListenerHandle>;
}

export const NativeMap = registerPlugin<NativeMapPlugin>("NativeMap");
