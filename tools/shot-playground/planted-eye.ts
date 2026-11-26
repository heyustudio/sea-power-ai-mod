import {Matrix4,PerspectiveCamera,Quaternion,Vector3} from 'three';

/** Pan the outgoing lens from a fixed eye, preserving the subject's screen position. */
export function trackFromPlantedEye(camera:PerspectiveCamera,previous:Vector3,current:Vector3){
  if(camera.position.distanceToSquared(previous)<1e-12||camera.position.distanceToSquared(current)<1e-12)return;
  const rotation=new Matrix4().lookAt(camera.position,previous,camera.up);
  const composition=new Quaternion().setFromRotationMatrix(rotation).invert().multiply(camera.quaternion);
  rotation.lookAt(camera.position,current,camera.up);
  camera.quaternion.setFromRotationMatrix(rotation).multiply(composition);
}
