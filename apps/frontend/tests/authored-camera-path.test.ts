import assert from 'node:assert/strict';
import test from 'node:test';
import type { StudioCameraConfig } from '../types/studio';
import { createAuthoredCameraPath } from '../features/tour/three/authored-camera-path';

const camera = (patch: Partial<StudioCameraConfig> = {}): StudioCameraConfig => ({
  mode:'ab',duration_sec:10,easing:'linear',fov:50,loop:false,keyframes:[],
  start_pos:{x:0,y:2,z:5},start_target:{x:0,y:0,z:0},end_pos:{x:10,y:2,z:5},end_target:{x:0,y:1,z:0},...patch,
});
test('authored A/B uses saved duration/easing and seeks backwards without accumulating state', () => {
  const linear=createAuthoredCameraPath(camera())!;
  assert.equal(linear.sample(2.5)!.position.x,2.5);
  linear.sample(9);
  assert.equal(linear.sample(2.5)!.position.x,2.5);
  assert.equal(linear.sample(-3)!.position.x,0);
  assert.equal(linear.sample(40)!.position.x,10);
  assert.equal(createAuthoredCameraPath(camera({easing:'easeInOut'}))!.sample(2.5)!.position.x,0.625);
  assert.equal(createAuthoredCameraPath(camera({easing:'smoothstep'}))!.sample(2.5)!.position.x,1.5625);
});
test('keyframes interpolate position target and FOV with outgoing segment easing', () => {
  const config=camera({mode:'keyframes',keyframes:[
    {id:'a',label:'A',time_sec:0,position:{x:0,y:1,z:4},target:{x:0,y:0,z:0},fov:40,easing:'linear'},
    {id:'b',label:'B',time_sec:4,position:{x:8,y:1,z:4},target:{x:0,y:2,z:0},fov:80,easing:'smoothstep'},
    {id:'c',label:'C',time_sec:10,position:{x:20,y:1,z:4},target:{x:0,y:4,z:0},fov:60,easing:'linear'},
  ]});
  const path=createAuthoredCameraPath(config)!;
  assert.equal(path.sample(2)!.position.x,4);
  assert.equal(path.sample(2)!.fov,60);
  assert.equal(path.sample(2)!.target.y,1);
  assert.equal(path.sample(7)!.position.x,14);
  assert.equal(path.sample(4)!.position.x,8);
  assert.equal(createAuthoredCameraPath({...config,loop:true})!.sample(12)!.position.x,4);
  assert.equal(createAuthoredCameraPath(camera({mode:'path'})),null);
  assert.equal(createAuthoredCameraPath(camera({duration_sec:NaN})),null);
});

test('imported A/B endpoint FOV and up vectors survive runtime integration',()=>{
  const path=createAuthoredCameraPath(camera({start_fov:35,end_fov:75,start_up:{x:0,y:1,z:0},end_up:{x:0,y:0,z:1}}))!;
  const pose=path.sample(5)!;
  assert.equal(pose.fov,55);
  assert.ok(Math.abs(pose.up!.y-Math.SQRT1_2)<1e-8);
  assert.ok(Math.abs(pose.up!.z-Math.SQRT1_2)<1e-8);
});
