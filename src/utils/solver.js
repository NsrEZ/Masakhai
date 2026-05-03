import { Euler, Matrix4, Quaternion, Vector3, Matrix3, MathUtils } from 'three'

import { 
    HEAD_SMOOTHING, BODY_SMOOTHING, HAND_SMOOTHING,
    lSHOULDER, rSHOULDER, lELBOW, rELBOW, lWRIST, rWRIST, lPINKY, rPINKY, lINDEX, rINDEX,
    lHIP, rHIP, lKNEE, rKNEE, lANKLE, rANKLE, lHEEL, rHEEL,
    WRIST, THUMB, INDEX, MIDDLE, RING, PINKY, FINGERS, LM_VIS_THRESH
} from '@/utils/constants'


// cache landmarks and transforms to avoid reallocation
const poseLms = new Array(33)
for (let lmIdx = 0; lmIdx < poseLms.length; lmIdx++) {
    poseLms[lmIdx] = new Vector3()
}

const handLms = new Array(21)
for (let lmIdx = 0; lmIdx < handLms.length; lmIdx++) {
    handLms[lmIdx] = new Vector3()
}

const headRotMat = new Matrix4()
const headEuler = new Euler()
const headQuat = new Quaternion()

const invIdentityMat = new Matrix4().invert()
const shoulderRotMat = new Matrix4()
const spineEuler = new Euler()
const spineQuat = new Quaternion()
const zRotQuat = new Quaternion(0, 0, 1, 0)

const axes = new Matrix3()
const xAxis = new Vector3(), yAxis = new Vector3(), zAxis = new Vector3()
const rotWorld = new Quaternion(), rotLocal = new Quaternion()
const userLimbWorld = new Vector3(), userLimbLocal = new Vector3()
const avatarLimbLocal = new Vector3(0, 1, 0)

// smoothed twist quats — persist across frames so slerp can blend into them
const lSmoothedTwist = new Quaternion()
const rSmoothedTwist = new Quaternion()

// stable palm knuckle landmark indices (base of index and pinky knuckles)
const PALM_INDEX_BASE = 5
const PALM_PINKY_BASE = 17


export function animateFace(meshes, blendshapes) {
    for (const blendshape of blendshapes) {
        // skip if confidence is too low
        if (blendshape['score'] < LM_VIS_THRESH) continue
        
        // mirror left and right
        let blendshapeName = blendshape['categoryName']
        if (blendshapeName.endsWith('Left')) {
            blendshapeName = blendshapeName.slice(0, -4) + 'Right'
        } else if (blendshapeName.endsWith('Right')) {
            blendshapeName = blendshapeName.slice(0, -5) + 'Left'
        }

        // apply to all affected meshes (e.g. face, teeth, etc.)
        for (const mesh of meshes) {
            if(!mesh) continue;
            const blenshapeIdx = mesh.morphTargetDictionary[blendshapeName]
            if (blenshapeIdx) {
                mesh.morphTargetInfluences[blenshapeIdx] = blendshape['score']
            }
        }
    }
}


export function rotateHead(bones, faceMatrix) {
    headRotMat.fromArray(faceMatrix)
    headEuler.setFromRotationMatrix(headRotMat)

    headEuler.set(headEuler.x / 2, -headEuler.y, -headEuler.z)
    headQuat.setFromEuler(headEuler)
    bones[0].quaternion.slerp(headQuat, HEAD_SMOOTHING)
    
    headEuler.set(headEuler.x / 10, -headEuler.y / 5, -headEuler.z / 5)
    headQuat.setFromEuler(headEuler)
    bones[1].quaternion.slerp(headQuat, HEAD_SMOOTHING)
    
    headEuler.set(headEuler.x / 20, -headEuler.y / 10, -headEuler.z / 10)
    headQuat.setFromEuler(headEuler)
    bones[2].quaternion.slerp(headQuat, HEAD_SMOOTHING)  
}


export function animateBody(bodyBones, legBones, landmarks, legsVisible, trackLegs, defaultLegQuats) {
    // cache landmark vectors
    landmarks.forEach((landmark, lmIdx) => {
        poseLms[lmIdx].set(-landmark.x, -landmark.y, -landmark.z)
    })

    // torso direction
    const shoulderX = poseLms[rSHOULDER].clone().sub(poseLms[lSHOULDER]).normalize()
    const shoulderY = poseLms[lSHOULDER].clone().lerp(poseLms[rSHOULDER], 0.5).normalize()
    const shoulderZ = shoulderX.clone().cross(shoulderY).normalize()
    shoulderRotMat.set(
        shoulderX.x, shoulderY.x, shoulderZ.x, 0,
        shoulderX.y, shoulderY.y, shoulderZ.y, 0,
        shoulderX.z, shoulderY.z, shoulderZ.z, 0,
        0, 0, 0, 1
    ).multiply(invIdentityMat)

    spineEuler.setFromRotationMatrix(shoulderRotMat)
    spineEuler.set(spineEuler.x / 16, spineEuler.y / 2, spineEuler.z / 2)
    spineQuat.setFromEuler(spineEuler)
    bodyBones[0].quaternion.slerp(spineQuat, BODY_SMOOTHING)
    bodyBones[1].quaternion.slerp(spineQuat, BODY_SMOOTHING)

    // user left arm, avatar right arm
    createShoulderAxes(poseLms[rSHOULDER], poseLms[lSHOULDER])
    solveRotation(bodyBones[2], poseLms[lSHOULDER], poseLms[lELBOW], BODY_SMOOTHING, false, 1.4)
    updateAxes()
    solveRotation(bodyBones[3], poseLms[lELBOW], poseLms[lWRIST], BODY_SMOOTHING, false, 1.4)
    poseLms[lINDEX].lerp(poseLms[lPINKY], 0.5)
    updateAxes()
    solveRotation(bodyBones[4], poseLms[lWRIST], poseLms[lINDEX], BODY_SMOOTHING, false, 1.4)

    // user right arm, avatar left arm
    createShoulderAxes(poseLms[lSHOULDER], poseLms[rSHOULDER])
    solveRotation(bodyBones[5], poseLms[rSHOULDER], poseLms[rELBOW], BODY_SMOOTHING, false, 1.4)
    updateAxes()
    solveRotation(bodyBones[6], poseLms[rELBOW], poseLms[rWRIST], BODY_SMOOTHING, false, 1.4)
    poseLms[rINDEX].lerp(poseLms[rPINKY], 0.5)
    updateAxes()
    solveRotation(bodyBones[7], poseLms[rWRIST], poseLms[rINDEX], BODY_SMOOTHING, false, 1.4)

    // TODO: wrist rotation (forearm twist)

    if (legsVisible && trackLegs) {
        // user left leg, avatar right leg
        createHipAxes(poseLms[lHIP], poseLms[rHIP])
        solveRotation(legBones[0], poseLms[lHIP], poseLms[lKNEE], BODY_SMOOTHING, true)
        updateAxes()
        solveRotation(legBones[1], poseLms[lKNEE], poseLms[lANKLE], BODY_SMOOTHING)
        updateAxes()
        solveRotation(legBones[2], poseLms[lANKLE], poseLms[lHEEL], BODY_SMOOTHING)

        // user right leg, avatar left leg
        createHipAxes(poseLms[lHIP], poseLms[rHIP])
        solveRotation(legBones[3], poseLms[rHIP], poseLms[rKNEE], BODY_SMOOTHING, true)
        updateAxes()
        solveRotation(legBones[4], poseLms[rKNEE], poseLms[rANKLE], BODY_SMOOTHING)
        updateAxes()
        solveRotation(legBones[5], poseLms[rANKLE], poseLms[rHEEL], BODY_SMOOTHING)
    } else {
        // reset legs if not detected
        resetRotations(legBones, defaultLegQuats)
    }
}


export function animateHand(wristBone, forearmBone, landmarks, handedness) {
    // cache landmarks
    landmarks.forEach((landmark, lmIdx) => {
        handLms[lmIdx].set(-landmark.x, -landmark.y, -landmark.z)
    })

    applyForearmTwist(wristBone, forearmBone, handedness)

    solveHand(wristBone, handedness)
}


export function resetBlendshapes(meshes) {
    for (const mesh of meshes) {
        for (const key in mesh.morphTargetInfluences) {
            mesh.morphTargetInfluences[key] = 0
        }
    }
}


export function resetRotations(bones, quats) {
    bones.forEach((bone, boneIdx) => {
        bone.quaternion.copy(quats[boneIdx])
    })
}


// x: orthogonal to y and z
// y: along shoulder blade
// z: along spine
function createShoulderAxes(landmarkFrom, landmarkTo) {
    yAxis.copy(landmarkTo.clone().sub(landmarkFrom).normalize())
    zAxis.copy(landmarkTo.clone().lerp(landmarkFrom, 0.5).negate().normalize())
    xAxis.copy(yAxis.clone().cross(zAxis).normalize())
    axes.set(
        xAxis.x, yAxis.x, zAxis.x,
        xAxis.y, yAxis.y, zAxis.y,
        xAxis.z, yAxis.z, zAxis.z
    )
}


// x: along waist
// y: along world y axis
// z: orthogonal to x and y
function createHipAxes(lHipLm, rHipLm) {
    xAxis.copy(lHipLm.clone().sub(rHipLm).normalize())
    yAxis.set(0, -1, 0)
    zAxis.copy(xAxis.clone().cross(yAxis).normalize())
    axes.set(
        xAxis.x, yAxis.x, zAxis.x,
        xAxis.y, yAxis.y, zAxis.y,
        xAxis.z, yAxis.z, zAxis.z
    )
}


function updateAxes() {
    rotWorld.setFromUnitVectors(yAxis, userLimbWorld)
    xAxis.applyQuaternion(rotWorld)
    yAxis.applyQuaternion(rotWorld)
    zAxis.applyQuaternion(rotWorld)
    axes.set(
        xAxis.x, yAxis.x, zAxis.x,
        xAxis.y, yAxis.y, zAxis.y,
        xAxis.z, yAxis.z, zAxis.z
    )
}


function solveRotation(avatarBone, parentLm, childLm, smoothing, isHip=false, zAmplifier=1.0) {
    const dir = childLm.clone().sub(parentLm)
    dir.z *= zAmplifier
    userLimbWorld.copy(dir).normalize()
    userLimbLocal.copy(userLimbWorld).applyMatrix3(axes.invert()).normalize()
    rotLocal.setFromUnitVectors(avatarLimbLocal, userLimbLocal)

    // hip identity rotation points leg up, make leg point down to avoid y rotation ambiguity (twisted hip)
    if (isHip) {
        rotLocal.multiplyQuaternions(zRotQuat, rotLocal)
    }

    avatarBone.quaternion.slerp(rotLocal, smoothing)
}


function applyForearmTwist(avatarWristBone, avatarForearmBone, handedness) {
    // Use stable palm-base landmarks (knuckle roots) instead of fingertips
    // This avoids jitter when fingers curl/extend during gestures
    const palmIndexBase = handLms[PALM_INDEX_BASE]
    const palmPinkyBase = handLms[PALM_PINKY_BASE]
    const palmMiddleBase = handLms[MIDDLE] // landmark 9, base of middle knuckle

    // 1. Force world matrix update so we read post-animateBody state
    avatarWristBone.updateMatrixWorld(true)

    const currentQuat = new Quaternion()
    avatarWristBone.getWorldQuaternion(currentQuat)

    // Bone's current local Y (pointing toward knuckles) and Z (palm normal) in world space
    const boneY = new Vector3(0, 1, 0).applyQuaternion(currentQuat).normalize()
    const boneZ = new Vector3(0, 0, 1).applyQuaternion(currentQuat).normalize()

    // 2. Build target palm frame from stable knuckle-base landmarks
    const targetY = palmMiddleBase.clone().sub(handLms[WRIST]).normalize()
    const targetX = new Vector3()
    if (handedness === 'Right') {
        targetX.copy(palmIndexBase.clone().sub(palmPinkyBase)).normalize()
    } else {
        targetX.copy(palmPinkyBase.clone().sub(palmIndexBase)).normalize()
    }
    // Palm normal (Z)
    const targetZ = targetX.clone().cross(targetY).normalize()

    // 3. Project both Z axes onto the twist plane (perpendicular to boneY)
    const projBoneZ   = boneZ.clone().projectOnPlane(boneY).normalize()
    const projTargetZ = targetZ.clone().projectOnPlane(boneY).normalize()

    if (projBoneZ.lengthSq() < 0.01 || projTargetZ.lengthSq() < 0.01) return

    // 4. Compute signed twist angle around boneY
    const perpX = boneY.clone().cross(projBoneZ).normalize()
    const rawTwistAngle = Math.atan2(projTargetZ.dot(perpX), projTargetZ.dot(projBoneZ))

    // 5. Build target twist quat (local Y-axis rotation)
    const targetTwistQuat = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), rawTwistAngle)

    // 6. Smooth the twist so gestures (thumbs-up etc.) don't spike
    const smoothedTwist = handedness === 'Right' ? rSmoothedTwist : lSmoothedTwist
    smoothedTwist.slerp(targetTwistQuat, 0.15)   // low alpha = very stable

    // 7. Split: forearm takes 60%, wrist takes 40%
    // Use slerp(identity, smoothed, t) to fractionate the rotation
    const identity = new Quaternion()
    const forearmTwist = identity.clone().slerp(smoothedTwist, 0.6)
    const wristTwist   = new Quaternion().slerp(smoothedTwist, 0.4)

    avatarForearmBone.quaternion.multiply(forearmTwist)
    avatarWristBone.quaternion.multiply(wristTwist)
}


function solveHand(avatarWristBone, handedness) {
    // bone children order:    ["LeftHandIndex1""LeftHandMiddle1""LeftHandPinky1" "LeftHandRing1""LeftHandThumb1"]
    // MediaPipe FINGERS order: [Thumb, Index, Middle, Ring, Pinky]
    const BONE_TO_FINGER = [1, 2, 4, 3, 0]
    for (let fingerIdx = 0; fingerIdx < avatarWristBone.children.length; fingerIdx++) {
        const realFingerId = BONE_TO_FINGER[fingerIdx]
        if (handedness == 'Right') {
            xAxis.copy(handLms[INDEX].clone().sub(handLms[PINKY]).normalize())
        } else {
            xAxis.copy(handLms[PINKY].clone().sub(handLms[INDEX]).normalize())
        }
        
        yAxis.copy(handLms[MIDDLE].clone().sub(handLms[WRIST]).normalize())
        zAxis.copy(xAxis.clone().cross(yAxis).normalize())
        axes.set(
            xAxis.x, yAxis.x, zAxis.x,
            xAxis.y, yAxis.y, zAxis.y,
            xAxis.z, yAxis.z, zAxis.z
        )

        // solve and apply finger rotations
        let avatarBone = avatarWristBone.children[fingerIdx]
        for (let landmarkIdx = FINGERS[realFingerId]; ; landmarkIdx++) {
            solveRotation(avatarBone, handLms[landmarkIdx], handLms[landmarkIdx + 1], HAND_SMOOTHING)
            
            // rotation constraints
            if (realFingerId > 0) {
                // Normal fingers
                avatarBone.rotation.y = 0
                avatarBone.rotation.x = clampRadiansToDegrees(avatarBone.rotation.x, -10, 100)
                if (landmarkIdx == FINGERS[realFingerId]) {
                    avatarBone.rotation.z = clampRadiansToDegrees(avatarBone.rotation.z, -20, 20)
                } else {
                    avatarBone.rotation.z = 0
                }
            } else {
                // Thumb (realFingerId == 0)
                // Thumbs need freedom on multiple axes to allow for gestures like "thumbs up"
                // The base joint (CMC) is essentially a saddle joint and needs yaw/pitch/roll
                // We'll leave the solved quaternion mostly intact, but clamp absurd bending if necessary
            }
            
            if (landmarkIdx == FINGERS[realFingerId] + 2) {
                break
            }
            avatarBone = avatarBone.children[0]
            updateAxes()
        }
    }
}
// value in radians, min/max in degrees
function clampRadiansToDegrees(value, min, max) {
    min = MathUtils.degToRad(min)
    max = MathUtils.degToRad(max)
    return Math.min(Math.max(value, min), max)
}